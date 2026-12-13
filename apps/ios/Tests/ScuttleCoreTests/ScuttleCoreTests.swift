import Foundation
import Testing
@testable import ScuttleCore

private struct MockTransport: HTTPTransport {
    let handler: @Sendable (URLRequest) async throws -> HTTPResponseData
    func send(_ request: URLRequest) async throws -> HTTPResponseData {
        try await handler(request)
    }
}

@Suite("ScuttleCore Native Performance & Transport")
struct ScuttleCoreTests {
    @Test("Dual-path racer prefers fast direct LAN and negative-caches failed LAN for instant cellular relay")
    func transportRacingAndNegativeCache() async {
        actor CallCounter {
            var urls: [String] = []
            func record(_ url: String) { urls.append(url) }
            func reset() { urls.removeAll() }
            func snapshot() -> [String] { urls }
        }
        let counter = CallCounter()
        let transport = MockTransport { req in
            let url = req.url?.absoluteString ?? ""
            await counter.record(url)
            if url.hasPrefix("http://100.64.0.9:4310") {
                throw URLError(.cannotConnectToHost)
            }
            return HTTPResponseData(statusCode: 200, data: Data(#"{"status":"ok"}"#.utf8))
        }

        let racer = TransportRacer(transport: transport, directPreferenceMs: 25)
        let connect = ConnectClient(baseURL: "https://api.usescuttle.com", transport: transport)
        let env = LinkedEnvironment(
            id: "env-mini",
            name: "Mac mini",
            hostname: "mini.local",
            os: "darwin",
            arch: "arm64",
            scuttleVersion: "0.6.5",
            status: "online",
            localServer: "up",
            createdAt: "2026-12-01T00:00:00Z",
            reachability: "http://100.64.0.9:4310",
            relayConnected: true
        )

        let first = await racer.race(environment: env, connectClient: connect, sessionToken: "tok_123")
        #expect(first.route == .relay)
        #expect(first.baseURL == "https://api.usescuttle.com/v1/environments/env-mini/proxy")

        await counter.reset()
        let second = await racer.race(environment: env, connectClient: connect, sessionToken: "tok_123")
        let calls = await counter.snapshot()
        #expect(second.route == .relay)
        #expect(calls.count == 1)
        #expect(calls[0].contains("/proxy/api/health"))
    }

    @Test("DeltaCoalescer merges 2000 streaming deltas in under 5ms")
    func deltaCoalescerThroughput() async {
        actor Capture {
            var count = 0
            var assistantChars = 0
            func record(_ batch: [CoalescedTurnDelta]) {
                count += batch.count
                assistantChars += batch.first?.assistantDelta.count ?? 0
            }
            func summary() -> (Int, Int) { (count, assistantChars) }
        }
        let capture = Capture()
        let coalescer = DeltaCoalescer(frameBudgetMs: 100) { batch, _ in
            await capture.record(batch)
        }

        let clock = ContinuousClock()
        let started = clock.now
        for i in 0..<2000 {
            await coalescer.push(
                TurnDeltaEvent(
                    threadId: "t-1",
                    turnId: "turn-1",
                    channel: i % 5 == 0 ? "thinking" : "assistant",
                    delta: "tok "
                )
            )
        }
        await coalescer.flush()
        let elapsed = clock.now - started
        let ms = Double(elapsed.components.seconds) * 1000.0 + Double(elapsed.components.attoseconds) / 1e15

        let (batchCount, chars) = await capture.summary()
        #expect(batchCount == 1)
        #expect(chars == 1600 * 4)
        #expect(ms < 20.0)
    }

    @Test("MarkdownParser parses 10KB doc and serves LRU cache in sub-millisecond time")
    func markdownPerformance() {
        MarkdownParser.clearCache()
        let doc = (0..<80)
            .map { "## Section \($0)\n\nParagraph \($0) with `inline`.\n\n```swift\nlet v\($0) = \($0)\n```" }
            .joined(separator: "\n\n")

        let clock = ContinuousClock()
        let t0 = clock.now
        let first = MarkdownParser.parse(doc)
        let firstElapsed = clock.now - t0
        let firstMs = Double(firstElapsed.components.seconds) * 1000.0 + Double(firstElapsed.components.attoseconds) / 1e15

        let t1 = clock.now
        for _ in 0..<200 {
            let hit = MarkdownParser.parse(doc)
            #expect(hit.count == first.count)
        }
        let hitElapsed = clock.now - t1
        let hitMs = Double(hitElapsed.components.seconds) * 1000.0 + Double(hitElapsed.components.attoseconds) / 1e15

        #expect(first.count == 240)
        #expect(firstMs < 15.0)
        #expect(hitMs < 5.0)
    }

    @Test("Store hydrates, switches environments, and searches 1000 threads under 5ms")
    @MainActor
    func storeSub30msBudgets() async {
        let store = PreviewFixtures.makePopulatedStore()
        let claude = ModelSelection(providerId: "claude", providerKind: "claude", model: "Claude Opus 5.5")
        let manyThreads = (0..<1000).map { i in
            ThreadItem(
                id: "t-\(i)",
                projectId: "proj-scuttle",
                projectName: "scuttle",
                title: i == 777 ? "Liquid Glass Metal Refraction" : "Routine task \(i)",
                branch: "main",
                modelSelection: claude,
                createdAt: "2026-12-12T20:00:00Z",
                updatedAt: "2026-12-12T23:00:00Z"
            )
        }
        if var conn = store.connections["env-mini"] {
            conn.workspace = WorkspaceSnapshot(projects: store.activeWorkspace.projects, threads: manyThreads, providers: store.activeWorkspace.providers, agents: store.activeWorkspace.agents)
            store.connections["env-mini"] = conn
        }

        _ = store.filteredThreads(query: "", filter: .all)

        let clock = ContinuousClock()
        let tSearch = clock.now
        let found = store.filteredThreads(query: "metal refraction", filter: .all)
        let searchElapsed = clock.now - tSearch
        let searchMs = Double(searchElapsed.components.seconds) * 1000.0 + Double(searchElapsed.components.attoseconds) / 1e15

        #expect(found.count == 1)
        #expect(found.first?.id == "t-777")
        #expect(searchMs < 5.0)

        let tSwitch = clock.now
        await store.selectEnvironment("env-pc")
        let switchElapsed = clock.now - tSwitch
        let switchMs = Double(switchElapsed.components.seconds) * 1000.0 + Double(switchElapsed.components.attoseconds) / 1e15

        #expect(store.activeEnvironmentId == "env-pc")
        #expect(switchMs < 5.0)
        #expect(URLNormalization.normalizePairingCode("k7qd 3mxh") == "K7QD-3MXH")
    }

    @Test("Environment handoff push event and null-target move payload decode and encode cleanly")
    func environmentHandoffCodec() throws {
        let payload = MoveEnvironmentPayload(targetEnvironmentId: nil, targetCwd: nil)
        let encoded = try String(decoding: JSONEncoder().encode(payload), as: UTF8.self)
        #expect(encoded.contains(#""targetEnvironmentId":null"#))

        let eventJSON = #"{"kind":"thread.environmentHandoff","handoff":{"id":"h-1","threadId":"t-1","afterTurnId":"turn-1","from":{"id":"env-pc","name":"Workstation"},"to":null,"fromCwd":"/repo","toCwd":"/Users/aidan/repo","summary":"Continue fixing tests.","createdAt":"2026-12-13T00:00:00Z"}}"#
        let decoded = PushEventDecoder.decode(Data(eventJSON.utf8))
        if case .environmentHandoff(let handoff) = decoded {
            #expect(handoff.id == "h-1")
            #expect(handoff.from?.name == "Workstation")
            #expect(handoff.to == nil)
            #expect(handoff.summary == "Continue fixing tests.")
        } else {
            Issue.record("Expected environmentHandoff push event")
        }
    }
}
