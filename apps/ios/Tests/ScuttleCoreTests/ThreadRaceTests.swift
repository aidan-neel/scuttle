import Foundation
import Testing
@testable import ScuttleCore

@MainActor
struct ThreadRaceTests {
    @Test(arguments: [false, true])
    func reloadKeepsLiveResolutionAndCompletion(completed: Bool) async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var stale = try #require(store.threadDetails[id]?.detail)
        let original = try #require(stale.turns.first)
        let pending = try #require(original.approvals.first)
        let running = ThreadTurn(
            id: original.id, threadId: id, userMessage: original.userMessage, status: "running",
            startedAt: original.startedAt, modelSelection: original.modelSelection, approvals: [pending])
        stale.thread.status = .needsInput(approvalId: pending.id)
        stale.turns = [running]
        store.threadDetails[id]?.detail = stale
        store.threadDetails[id]?.streaming = StreamingState(
            turnId: running.id, assistantText: "Partial", thinkingText: "", updatedAt: Date())

        let history = ThreadTurn(
            id: "older", threadId: id, userMessage: "Earlier", startedAt: original.startedAt,
            modelSelection: original.modelSelection)
        stale.turns.insert(history, at: 0)
        let data = try JSONEncoder().encode(stale)
        let resolved = PendingApproval(
            id: pending.id, threadId: id, turnId: original.id, title: pending.title,
            options: pending.options, status: "resolved", createdAt: pending.createdAt)
        var settled = original
        settled.approvals = [resolved]
        let event: ServerPushEvent = completed ? .turnUpserted(settled) : .approvalUpdated(resolved)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await store.handleServerEvent(environmentId: "env-mini", event: event)
                return HTTPResponseData(statusCode: 200, data: data)
            })

        await store.openThread(id)

        let detail = try #require(store.threadDetails[id]?.detail)
        #expect(detail.turns.map(\.id) == [history.id, original.id])
        #expect(detail.turns.last?.approvals == [resolved])
        #expect(detail.turns.last?.status == (completed ? "completed" : "running"))
        #expect(!detail.thread.status.isNeedsInput)
        #expect(detail.thread.status.isRunning == !completed)
        #expect((store.threadDetails[id]?.streaming == nil) == completed)
    }

    @Test func reloadRetainsNewTurnAndEnvironmentSwitchResetsRevisions() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var fetched = try #require(store.threadDetails[id]?.detail)
        fetched.turns[0].approvals = []
        fetched.thread.status = .idle
        store.threadDetails[id]?.detail = fetched
        let data = try JSONEncoder().encode(fetched)
        let next = ThreadTurn(
            id: "next", threadId: id, userMessage: "Next", status: "running",
            startedAt: fetched.thread.updatedAt, modelSelection: fetched.thread.modelSelection)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await store.handleServerEvent(environmentId: "env-mini", event: .turnUpserted(next))
                return HTTPResponseData(statusCode: 200, data: data)
            })

        await store.openThread(id)
        #expect(store.threadDetails[id]?.detail?.turns == fetched.turns + [next])
        #expect(store.threadDetails[id]?.detail?.thread.status.isRunning == true)

        store.approvalRevisions["approval"] = 1
        store.activeEnvironmentId = "env-pc"
        #expect(store.threadDetailRevisions.isEmpty)
        #expect(store.approvalRevisions.isEmpty)
    }

    @Test func pendingTurnPushDoesNotHideRejectedApproval() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let turn = try #require(store.threadDetails[id]?.detail?.turns.first)
        let pending = try #require(turn.approvals.first)
        await store.handleServerEvent(environmentId: "env-mini", event: .approvalUpdated(pending))
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await store.handleServerEvent(environmentId: "env-mini", event: .turnUpserted(turn))
                throw URLError(.networkConnectionLost)
            })

        await store.respondApproval(threadId: id, approvalId: pending.id, optionId: "allow")

        #expect(store.threadDetails[id]?.error != nil)
        #expect(store.threadDetails[id]?.detail?.thread.status.isNeedsInput == true)
        #expect(store.threadDetails[id]?.detail?.turns.first?.approvals == [pending])
    }

    @Test func settlingOneTurnKeepsTheNextTurnsBufferedText() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let coalescer = DeltaCoalescer(frameBudgetMs: 60_000) { batch, duration in
            await store.applyDeltaBatch(batch, durationMs: duration)
        }
        for turn in ["a", "b"] {
            await coalescer.push(TurnDeltaEvent(threadId: id, turnId: turn, channel: "assistant", delta: turn))
        }
        await coalescer.clearTurn("a")
        await coalescer.flush()

        #expect(store.threadDetails[id]?.streaming?.assistantText == "b")
    }

    @Test func onlyAvailableLocalProjectsAllowCreation() throws {
        func decode(_ extra: String) throws -> Project {
            let json = """
                {"id":"p","name":"P","path":"/p","isGitRepo":true,
                 "defaultBranch":"main","createdAt":"","updatedAt":""\(extra)}
                """
            return try JSONDecoder().decode(Project.self, from: Data(json.utf8))
        }

        let remote = try decode(#","environment":{"id":"r","name":"Remote"}"#)
        let missing = try decode(#","folderMissing":true"#)
        let local = try decode("")
        #expect(remote.environment?.id == "r")
        #expect(!remote.canCreateLocalThread)
        #expect(missing.folderMissing == true)
        #expect(!missing.canCreateLocalThread)
        #expect(local.canCreateLocalThread)
    }

    @Test(arguments: [false, true])
    func coldLoadReplaysLiveEventWithoutExtraFetch(completed: Bool) async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var stale = try #require(store.threadDetails[id]?.detail)
        let original = try #require(stale.turns.first)
        let pending = try #require(original.approvals.first)
        let running = ThreadTurn(
            id: original.id, threadId: id, userMessage: original.userMessage, status: "running",
            startedAt: original.startedAt, modelSelection: original.modelSelection, approvals: [pending])
        stale.thread.status = .needsInput(approvalId: pending.id)
        stale.turns = [running]

        let resolved = PendingApproval(
            id: pending.id, threadId: id, turnId: original.id, title: pending.title,
            options: pending.options, status: "resolved", createdAt: pending.createdAt)
        var settledTurn = completed ? original : running
        settledTurn.approvals = [resolved]

        let staleData = try JSONEncoder().encode(stale)
        let event: ServerPushEvent = completed ? .turnUpserted(settledTurn) : .approvalUpdated(resolved)

        actor FetchCounter {
            var count = 0
            func next() -> Int { count += 1; return count }
        }
        let counter = FetchCounter()
        store.threadDetails.removeValue(forKey: id)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                _ = await counter.next()
                await store.handleServerEvent(environmentId: "env-mini", event: event)
                return HTTPResponseData(statusCode: 200, data: staleData)
            })

        await store.openThread(id)

        #expect(await counter.count == 1)
        let detail = try #require(store.threadDetails[id]?.detail)
        #expect(detail.turns.last?.approvals == [resolved])
        #expect(detail.turns.last?.status == (completed ? "completed" : "running"))
        #expect(!detail.thread.status.isNeedsInput)
        #expect(detail.thread.status.isRunning == !completed)
    }

    @Test func prefetchRacingWithOpenThreadPreservesLiveCompletionAndStreaming() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var stale = try #require(store.threadDetails[id]?.detail)
        let original = try #require(stale.turns.first)
        let pending = try #require(original.approvals.first)
        let running = ThreadTurn(
            id: original.id, threadId: id, userMessage: original.userMessage, status: "running",
            startedAt: original.startedAt, modelSelection: original.modelSelection, approvals: [pending])
        stale.thread.status = .needsInput(approvalId: pending.id)
        stale.turns = [running]

        let resolved = PendingApproval(
            id: pending.id, threadId: id, turnId: original.id, title: pending.title,
            options: pending.options, status: "resolved", createdAt: pending.createdAt)
        var settledTurn = original
        settledTurn.approvals = [resolved]
        let completedTurn = settledTurn
        let staleData = try JSONEncoder().encode(stale)

        actor Gate {
            var openStarted = false
            var openReleased = false
            var startWaiter: CheckedContinuation<Void, Never>?
            var releaseWaiter: CheckedContinuation<Void, Never>?
            func markOpenStarted() {
                openStarted = true
                startWaiter?.resume()
                startWaiter = nil
            }
            func waitForOpenStart() async {
                if openStarted { return }
                await withCheckedContinuation { startWaiter = $0 }
            }
            func waitForOpenRelease() async {
                if openReleased { return }
                await withCheckedContinuation { releaseWaiter = $0 }
            }
            func releaseOpen() {
                openReleased = true
                releaseWaiter?.resume()
                releaseWaiter = nil
            }
        }
        let gate = Gate()
        let openClient = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await gate.markOpenStarted()
                await gate.waitForOpenRelease()
                return HTTPResponseData(statusCode: 200, data: staleData)
            })
        let prefetchClient = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await gate.waitForOpenStart()
                await store.handleServerEvent(environmentId: "env-mini", event: .turnUpserted(completedTurn))
                return HTTPResponseData(statusCode: 200, data: staleData)
            })
        store.envClients["env-mini"] = openClient
        store.threadDetails.removeValue(forKey: id)

        let openTask = Task { await store.openThread(id) }
        let prefetchTask = Task {
            try? await store.fetchAndApplyThreadDetail(
                threadId: id, envId: "env-mini", client: prefetchClient, isPrefetch: true
            )
        }
        await prefetchTask.value
        await gate.releaseOpen()
        await openTask.value

        let detail = try #require(store.threadDetails[id]?.detail)
        #expect(detail.turns.last?.status == "completed")
        #expect(detail.turns.last?.approvals == [resolved])
        #expect(!detail.thread.status.isNeedsInput)
        #expect(!detail.thread.status.isRunning)
    }

    @Test func prefetchDropsResponseAfterEnvironmentSwitch() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let stale = try #require(store.threadDetails[id]?.detail)
        let staleData = try JSONEncoder().encode(stale)
        let client = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await MainActor.run { store.activeEnvironmentId = "env-pc" }
                return HTTPResponseData(statusCode: 200, data: staleData)
            })
        store.threadDetails.removeValue(forKey: id)

        try await store.fetchAndApplyThreadDetail(
            threadId: id, envId: "env-mini", client: client, isPrefetch: true
        )
        #expect(store.threadDetails[id] == nil)
    }

    @Test func mergeTurnKeepsLongerServerTextWhenBothRunning() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var fetched = try #require(store.threadDetails[id]?.detail)
        let base = try #require(fetched.turns.first)
        fetched.turns = [
            ThreadTurn(
                id: base.id, threadId: id, userMessage: base.userMessage,
                assistantMessage: "Longer authoritative server text", status: "running",
                startedAt: base.startedAt, modelSelection: base.modelSelection)
        ]
        var current = fetched
        current.turns = [
            ThreadTurn(
                id: base.id, threadId: id, userMessage: base.userMessage,
                assistantMessage: "Short", status: "running",
                startedAt: base.startedAt, modelSelection: base.modelSelection)
        ]

        let merged = ThreadDetailMerger.merge(fetched: fetched, current: current)
        #expect(merged.turns.first?.assistantMessage == "Longer authoritative server text")
    }

    @Test func mergerClearsStaleRunningStatusWhenFetchedThreadIsIdle() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var fetched = try #require(store.threadDetails[id]?.detail)
        fetched.turns[0].approvals = []
        fetched.thread.status = .idle
        var current = fetched
        current.thread.status = .running(startedAt: fetched.thread.updatedAt, phase: "working")

        let merged = ThreadDetailMerger.merge(fetched: fetched, current: current)
        #expect(merged.thread.status == .idle)
    }

    @Test func coldLoadReplayNeverRegressesNewerFetchedTurnOrApproval() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var newer = try #require(store.threadDetails[id]?.detail)
        let base = try #require(newer.turns.first)
        let pending = try #require(base.approvals.first)
        let resolved = PendingApproval(
            id: pending.id, threadId: id, turnId: base.id, title: pending.title,
            options: pending.options, status: "resolved", createdAt: pending.createdAt)
        let doneActivity = ActivityItem(
            id: "act-1", turnId: base.id, threadId: id, kind: "command", label: "test", activeLabel: "test",
            status: "completed", startedAt: base.startedAt, durationMs: 50)
        var completedTurn = base
        completedTurn.approvals = [resolved]
        completedTurn.activities = [doneActivity]
        newer.turns = [completedTurn]
        newer.thread.status = .idle

        let staleActivity = ActivityItem(
            id: "act-1", turnId: base.id, threadId: id, kind: "command", label: "test", activeLabel: "test",
            status: "running", startedAt: base.startedAt)
        let staleTurn = ThreadTurn(
            id: base.id, threadId: id, userMessage: base.userMessage, assistantMessage: "Partial",
            status: "running", startedAt: base.startedAt, modelSelection: base.modelSelection,
            activities: [staleActivity], approvals: [pending])

        let newerData = try JSONEncoder().encode(newer)
        store.threadDetails.removeValue(forKey: id)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await store.handleServerEvent(environmentId: "env-mini", event: .turnUpserted(staleTurn))
                await store.handleServerEvent(environmentId: "env-mini", event: .approvalUpdated(pending))
                await store.handleServerEvent(environmentId: "env-mini", event: .turnActivity(staleActivity))
                return HTTPResponseData(statusCode: 200, data: newerData)
            })

        await store.openThread(id)

        let detail = try #require(store.threadDetails[id]?.detail)
        #expect(detail.turns.first?.status == "completed")
        #expect(detail.turns.first?.approvals == [resolved])
        #expect(detail.turns.first?.activities == [doneActivity])
        #expect(detail.thread.status == .idle)
    }

    @Test func coldLoadReconcilesStreamingPrefixAndThinking() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var fetched = try #require(store.threadDetails[id]?.detail)
        let base = try #require(fetched.turns.first)
        let running = ThreadTurn(
            id: base.id, threadId: id, userMessage: base.userMessage,
            assistantMessage: "Hello", thinkingText: "Analyzing", status: "running",
            startedAt: base.startedAt, modelSelection: base.modelSelection)
        fetched.turns = [running]
        fetched.thread.status = .running(startedAt: base.startedAt, phase: "working")
        let data = try JSONEncoder().encode(fetched)

        store.threadDetails.removeValue(forKey: id)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await MainActor.run {
                    store.applyDeltaBatch(
                        [CoalescedTurnDelta(
                            environmentId: "env-mini", threadId: id, turnId: base.id,
                            assistantDelta: " world", thinkingDelta: "")],
                        durationMs: 0.1)
                }
                return HTTPResponseData(statusCode: 200, data: data)
            })

        await store.openThread(id)

        let streaming = try #require(store.threadDetails[id]?.streaming)
        #expect(streaming.assistantText == "Hello world")
        #expect(streaming.thinkingText == "Analyzing")
        #expect(streaming.seededFromDetail)
    }

    @Test func inactiveEnvironmentDeltaIsIgnoredByApplyDeltaBatch() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        var detail = try #require(store.threadDetails[id]?.detail)
        let base = try #require(detail.turns.first)
        detail.turns = [
            ThreadTurn(
                id: base.id, threadId: id, userMessage: base.userMessage,
                assistantMessage: "Active", status: "running",
                startedAt: base.startedAt, modelSelection: base.modelSelection)
        ]
        store.threadDetails[id]?.detail = detail
        store.threadDetails[id]?.streaming = nil

        store.applyDeltaBatch(
            [CoalescedTurnDelta(
                environmentId: "env-pc", threadId: id, turnId: base.id,
                assistantDelta: " leaked", thinkingDelta: "")],
            durationMs: 0.1)

        #expect(store.threadDetails[id]?.streaming == nil)
    }

    @Test func environmentEpochPreventsStaleFetchDeferFromClearingNewFetch() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let detail = try #require(store.threadDetails[id]?.detail)
        let data = try JSONEncoder().encode(detail)

        actor Gate {
            var released = false
            var waiter: CheckedContinuation<Void, Never>?
            func wait() async {
                if released { return }
                await withCheckedContinuation { waiter = $0 }
            }
            func release() { released = true; waiter?.resume(); waiter = nil }
        }
        let gate = Gate()
        let staleClient = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await gate.wait()
                return HTTPResponseData(statusCode: 200, data: data)
            })
        store.threadDetails.removeValue(forKey: id)
        let staleTask = Task {
            try? await store.fetchAndApplyThreadDetail(
                threadId: id, envId: "env-mini", client: staleClient, isPrefetch: false)
        }
        await Task.yield()

        store.activeEnvironmentId = "env-pc"
        store.activeEnvironmentId = "env-mini"
        store.inFlightThreadFetches[id] = 1
        await gate.release()
        await staleTask.value

        #expect(store.inFlightThreadFetches[id] == 1)
    }
}
