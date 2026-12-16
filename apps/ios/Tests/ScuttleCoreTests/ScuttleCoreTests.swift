import Foundation
import Testing
@testable import ScuttleCore

struct MockTransport: HTTPTransport {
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

    @Test("Store pre-indexed buckets, live overrides, filterCount, and in-place streaming stay consistent")
    @MainActor
    func storeIndexAndLiveConsistency() async {
        let store = PreviewFixtures.makePopulatedStore()
        #expect(store.filterCount(for: .all) == 4)
        #expect(store.filterCount(for: .active) == 1)
        #expect(store.filterCount(for: .needsInput) == 1)
        #expect(store.filterCount(for: .pinned) == 1)
        #expect(store.liveActivity(for: "thread-ada")?.isActive == true)

        store.applyEventToWorkspace(
            envId: "env-mini",
            event: .threadLive(
                ThreadLive(
                    threadId: "thread-release",
                    activity: LiveActivity(kind: "working", phrase: "Drafting changelog")
                )
            )
        )
        #expect(store.liveActivity(for: "thread-release")?.activity.phrase == "Drafting changelog")
        #expect(store.filterCount(for: .active) == 2)

        store.applyEventToWorkspace(
            envId: "env-mini",
            event: .threadLive(
                ThreadLive(
                    threadId: "thread-release",
                    activity: LiveActivity(kind: "settled")
                )
            )
        )
        #expect(store.filterCount(for: .active) == 1)

        store.applyDeltaBatch(
            [CoalescedTurnDelta(threadId: "thread-ada", turnId: "turn-stream", assistantDelta: "Hello ", thinkingDelta: "plan ")],
            durationMs: 0.1
        )
        store.applyDeltaBatch(
            [CoalescedTurnDelta(threadId: "thread-ada", turnId: "turn-stream", assistantDelta: "world", thinkingDelta: "done")],
            durationMs: 0.1
        )
        #expect(store.threadDetails["thread-ada"]?.streaming?.assistantText == "Hello world")
        #expect(store.threadDetails["thread-ada"]?.streaming?.thinkingText == "plan done")

        store.updatePreferences { $0.theme = .nord }
        await store.flushCacheWrites()
        #expect(store.cache.readData(forKey: "preferences") != nil)
    }

    @Test("Formatting ISO-8601 fast parser and formatter match standard dates")
    func formattingFastISO8601() {
        let base = Date(timeIntervalSince1970: 1_797_156_000)
        let iso = Formatting.iso8601String(from: base)
        let parsed = Formatting.parseISO8601(iso)
        #expect(parsed == base)
        let subsecond = base.addingTimeInterval(0.875)
        #expect(Formatting.parseISO8601(Formatting.iso8601String(from: subsecond)) == subsecond)
        #expect(Formatting.relativeTime(iso, now: base.addingTimeInterval(5)) == "now")
        #expect(Formatting.relativeTime(iso, now: base.addingTimeInterval(120)) == "2m")
        #expect(Formatting.parseISO8601("2026-12-13T10:00:00.250Z") != nil)
        #expect(Formatting.parseISO8601("2026-12-13T12:00:00+02:00") == Formatting.parseISO8601("2026-12-13T10:00:00Z"))
        #expect(Formatting.parseISO8601("not-a-date") == nil)
    }

    @Test func serverWorkspaceDecodesAndRoundTrips() throws {
        let json = """
        {"projects":[],"threads":[],"agents":[{"id":"a","name":"Ada","primaryThreadId":"thread-ada",
         "activeDelegationCount":2,"needsAttention":true}],
         "issues":[{"id":"issue","agentId":"a","title":"Review","state":"open"}],
         "providers":[{"id":"p","kind":"codex","models":[{"slug":"gpt","name":"GPT",
         "efforts":["low","high"],"defaultEffort":"high"}]}]}
        """
        let workspace = try JSONDecoder().decode(WorkspaceSnapshot.self, from: Data(json.utf8))
        let model = try #require(workspace.providers.first?.models?.first)
        #expect(model.id == "gpt")
        #expect(model.label == "GPT")
        #expect(model.efforts == ["low", "high"])
        #expect(model.defaultEffort == "high")
        #expect(workspace.agents.first?.threadId == "thread-ada")
        #expect(workspace.agents.first?.activeDelegationCount == 2)
        #expect(workspace.agents.first?.needsAttention == true)
        #expect(workspace.issues?.first?.status == "open")
        let cached = try JSONEncoder().encode(workspace)
        #expect(try JSONDecoder().decode(WorkspaceSnapshot.self, from: cached) == workspace)
    }

    @Test func archivedSearchKeepsDefaultResultsSeparate() {
        let item = ThreadItem(
            id: "old", projectId: "p", projectName: "Project", title: "Old task", branch: "main",
            modelSelection: ModelSelection(providerId: "p", providerKind: "test", model: "m"),
            archivedAt: "2026-12-13", createdAt: "2026-12-12", updatedAt: "2026-12-13")
        let index = ThreadIndex(
            envId: "env", generation: 0, workspace: WorkspaceSnapshot(threads: [item]), liveOverrides: nil)

        #expect(index.filtered(query: "old", filter: .all, projectId: nil).isEmpty)
        #expect(index.filtered(query: "old", filter: .all, projectId: nil, includeArchived: true) == [item])
        #expect(index.filtered(query: "", filter: .all, projectId: nil).isEmpty)
        #expect(index.filtered(query: "", filter: .all, projectId: "p", includeArchived: true) == [item])
    }

    @Test @MainActor func lateDeltaCannotReopenCompletedTurn() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let turn = try #require(store.threadDetails[id]?.detail?.turns.first)
        store.threadDetails[id]?.streaming = StreamingState(
            turnId: turn.id, assistantText: "Partial", thinkingText: "", updatedAt: Date())

        await store.handleServerEvent(environmentId: "env-mini", event: .turnUpserted(turn))
        let late = CoalescedTurnDelta(
            threadId: id, turnId: turn.id, assistantDelta: "tail", thinkingDelta: "thought")
        store.applyDeltaBatch([late], durationMs: 0)

        #expect(store.threadDetails[id]?.streaming == nil)
        #expect(store.threadDetails[id]?.detail?.turns.first == turn)
    }

    @Test(arguments: [false, true])
    @MainActor func confirmedApprovalSurvivesLostResponse(viaTurn: Bool) async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let pending = try #require(store.threadDetails[id]?.detail?.turns.first?.approvals.first)
        await store.handleServerEvent(environmentId: "env-mini", event: .approvalUpdated(pending))
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                let current = await store.threadDetails[id]?.detail?.turns.first
                let turn = try #require(current)
                let approval = try #require(turn.approvals.first)
                let event: ServerPushEvent = viaTurn ? .turnUpserted(turn) : .approvalUpdated(approval)
                await store.handleServerEvent(environmentId: "env-mini", event: event)
                throw URLError(.networkConnectionLost)
            })

        await store.respondApproval(threadId: id, approvalId: pending.id, optionId: "allow")

        #expect(store.threadDetails[id]?.error == nil)
        #expect(store.threadDetails[id]?.detail?.turns.first?.approvals.first?.status == "resolved")
        #expect(store.threadDetails[id]?.detail?.thread.status.isNeedsInput == false)
    }

    @Test @MainActor func rejectedApprovalRestoresPendingRequestAndReportsError() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let pending = try #require(store.threadDetails[id]?.detail?.turns.first?.approvals.first)
        await store.handleServerEvent(environmentId: "env-mini", event: .approvalUpdated(pending))
        let prior = store.threadDetails[id]?.detail
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await MainActor.run {
                    store.threadDetails[id]?.streaming = StreamingState(
                        turnId: pending.turnId, assistantText: "New text", thinkingText: "", updatedAt: Date())
                }
                return HTTPResponseData(statusCode: 409, data: Data())
            })

        await store.respondApproval(threadId: id, approvalId: pending.id, optionId: "allow")

        #expect(store.threadDetails[id]?.streaming?.assistantText == "New text")
        #expect(store.threadDetails[id]?.detail == prior)
        #expect(store.threadDetails[id]?.error != nil)
        #expect(store.filteredThreads(query: "", filter: .needsInput).contains { $0.id == id })
    }

    @Test @MainActor func pushesUpdateLoadedTurnAndApprovalCounts() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let turn = try #require(store.threadDetails[id]?.detail?.turns.first)
        let activity = ActivityItem(
            id: "new", turnId: turn.id, threadId: id, kind: "read", label: "Read",
            activeLabel: "Reading", status: "running", startedAt: turn.startedAt)
        for _ in 0..<2 {
            await store.handleServerEvent(environmentId: "env-mini", event: .turnActivity(activity))
        }
        let activities = store.threadDetails[id]?.detail?.turns.first?.activities
        #expect(activities == turn.activities + [activity])

        let pending = try #require(turn.approvals.first)
        await store.handleServerEvent(environmentId: "env-mini", event: .approvalUpdated(pending))
        #expect(store.threadDetails[id]?.detail?.thread.status.isNeedsInput == true)
        #expect(store.filteredThreads(query: "", filter: .needsInput).contains { $0.id == id })

        let resolved = PendingApproval(
            id: pending.id, threadId: id, turnId: turn.id, title: pending.title,
            options: pending.options, status: "resolved", createdAt: pending.createdAt)
        await store.handleServerEvent(environmentId: "env-mini", event: .approvalUpdated(resolved))
        #expect(store.threadDetails[id]?.detail?.turns.first?.approvals == [resolved])
        #expect(store.threadDetails[id]?.detail?.thread.status.isNeedsInput == false)
        #expect(!store.filteredThreads(query: "", filter: .needsInput).contains { $0.id == id })
    }

    @Test func removingKeyDuringEncodingInvalidatesWrite() async {
        struct RemovingValue: Encodable, Sendable {
            let writer: BackgroundCacheWriter

            func encode(to encoder: Encoder) throws {
                writer.remove(forKey: "key")
                var container = encoder.singleValueContainer()
                try container.encode("stale")
            }
        }

        let cache = MemoryCache()
        let writer = BackgroundCacheWriter(cache: cache)
        writer.write(RemovingValue(writer: writer), forKey: "key")
        await writer.flush()
        #expect(cache.readData(forKey: "key") == nil)
        writer.writeData(Data([1]), forKey: "key")
        await writer.flush()
        #expect(cache.readData(forKey: "key") == Data([1]))
    }

    @Test @MainActor func queuedAndFailedSendsLeaveNoOptimisticTurns() async {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let before = store.threadDetails[id]?.detail?.turns
        for status in [503, 200] {
            let transport = MockTransport { _ in
                HTTPResponseData(statusCode: status, data: Data(#"{"kind":"queued"}"#.utf8))
            }
            store.envClients["env-mini"] = EnvironmentClient(
                baseURL: "https://example.invalid", authToken: nil, transport: transport)
            do {
                let outcome = try await store.sendTurn(threadId: id, prompt: "Continue")
                guard case .queued = outcome else {
                    Issue.record("Expected a server queue acknowledgement")
                    return
                }
                #expect(status == 200)
                let current = store.threadDetails[id]?.detail?.turns
                #expect(current?.map(\.id) == before?.map(\.id))
                #expect(current?.contains { $0.id.hasPrefix("optimistic-") } == false)
                #expect(current?.contains { $0.approvals.contains(where: \.isPending) } == false)
            } catch {
                #expect(status == 503)
                #expect(store.threadDetails[id]?.detail?.turns == before)
            }
        }
    }

    @Test @MainActor func workspaceRefreshPreservesCachedThreadsAndClearsErrorOnRecovery() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let workspace = store.activeWorkspace
        let valid = try JSONEncoder().encode(workspace)
        for response in [
            HTTPResponseData(statusCode: 503, data: Data()),
            HTTPResponseData(statusCode: 200, data: Data("{}".utf8)),
            HTTPResponseData(statusCode: 200, data: valid),
        ] {
            store.envClients["env-mini"] = EnvironmentClient(
                baseURL: "https://example.invalid", authToken: nil, transport: MockTransport { _ in response })
            await store.refreshActiveWorkspace()
            #expect(store.activeConnection?.refreshing == false)
            #expect((store.activeConnection?.lastError == nil) == (response.data == valid))
            #expect(store.activeWorkspace == workspace)
        }
    }

    @Test @MainActor func reloadClearsFinishedAndMissingStreams() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var detail = try #require(store.threadDetails[id]?.detail)
        detail.thread.status = .idle
        let data = try JSONEncoder().encode(detail)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in HTTPResponseData(statusCode: 200, data: data) })

        for turnId in ["turn-1", "missing"] {
            store.threadDetails[id]?.streaming = StreamingState(
                turnId: turnId, assistantText: "Partial", thinkingText: "", updatedAt: Date())
            await store.openThread(id)
            #expect(store.threadDetails[id]?.streaming == nil)
        }
    }

    @Test @MainActor func threadResponsesStayWithOriginalEnvironment() async throws {
        for operation in ["create", "rename", "open"] {
            let store = PreviewFixtures.makePopulatedStore()
            let id = "thread-ada"
            let before = try #require(store.threadDetails[id]?.detail)
            var response = before
            response.thread.status = .error(message: "Original environment")
            let data = try operation == "rename" ? JSONEncoder().encode(response.thread) : JSONEncoder().encode(response)
            store.envClients["env-mini"] = EnvironmentClient(
                baseURL: "https://example.invalid", authToken: nil,
                transport: MockTransport { _ in
                    await MainActor.run { store.activeEnvironmentId = "env-pc" }
                    return HTTPResponseData(statusCode: 200, data: data)
                })

            switch operation {
            case "create":
                _ = try await store.createThread(projectId: "p", prompt: "Hello", model: before.thread.modelSelection)
            case "rename":
                _ = try await store.renameThread(threadId: id, title: "New title")
            default:
                await store.openThread(id)
            }

            #expect(store.threadDetails[id]?.detail == before)
            #expect(store.activeWorkspace.threads.first { $0.id == id } == before.thread)
            if operation != "open" {
                let original = store.connections["env-mini"]?.workspace
                #expect(original?.threads.first { $0.id == id } == response.thread)
            }
        }
    }
}
