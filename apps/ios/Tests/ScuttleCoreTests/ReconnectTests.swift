import Foundation
import Testing
@testable import ScuttleCore

private final class FakePathMonitor: NetworkPathMonitoring, @unchecked Sendable {
    private let lock = NSLock()
    private var handler: (@Sendable () -> Void)?

    func start(onChange: @escaping @Sendable () -> Void) {
        lock.lock()
        handler = onChange
        lock.unlock()
    }

    func cancel() {
        lock.lock()
        handler = nil
        lock.unlock()
    }

    func fire() {
        lock.lock()
        let current = handler
        lock.unlock()
        current?()
    }
}

@MainActor
struct ReconnectTests {
    private var model: ModelSelection {
        ModelSelection(providerId: "p", providerKind: "test", model: "m")
    }

    private func makeEnvironment(reachability: String?) -> LinkedEnvironment {
        LinkedEnvironment(
            id: "env-1", name: "PC", hostname: "pc", os: "linux", arch: "x64",
            scuttleVersion: "0.7.1", status: "online", localServer: "up", createdAt: "",
            reachability: reachability, relayConnected: true)
    }

    private func makeThread() -> ThreadItem {
        ThreadItem(
            id: "thread-1", projectId: "p", projectName: "P", title: "T",
            modelSelection: model, createdAt: "", updatedAt: "")
    }

    private func makeApproval(id: String, turnId: String, kind: String = "permission") -> PendingApproval {
        PendingApproval(
            id: id, threadId: "thread-1", turnId: turnId, kind: kind, title: "Approve?", options: [], createdAt: "")
    }

    private func makeTurn(id: String, status: String, approvals: [PendingApproval]) -> ThreadTurn {
        ThreadTurn(
            id: id, threadId: "thread-1", userMessage: "Hi", status: status, startedAt: "",
            modelSelection: model, approvals: approvals)
    }

    @Test func defaultRuntimeModeIsFullAccess() {
        let item = makeThread()
        #expect(item.runtimeMode == "full-access")
        let create = CreateThreadPayload(projectId: "p", prompt: "Hi", modelSelection: model)
        #expect(create.runtimeMode == "full-access")
        let send = SendTurnPayload(prompt: "Hi")
        #expect(send.runtimeMode == "full-access")
    }

    @Test func pendingApprovalsOnlyShowForLatestRunningTurn() {
        let thread = makeThread()
        let firstPending = makeApproval(id: "a1", turnId: "t1")
        let latestPending = makeApproval(id: "a2", turnId: "t2")

        for status in ["completed", "failed", "interrupted"] {
            let detail = ThreadDetail(
                thread: thread,
                turns: [makeTurn(id: "t1", status: status, approvals: [firstPending])])
            #expect(detail.pendingApprovals.isEmpty)
            #expect(detail.pendingApprovals(for: detail.turns[0]).isEmpty)
        }

        let running = ThreadDetail(
            thread: thread,
            turns: [makeTurn(id: "t1", status: "running", approvals: [firstPending])])
        #expect(running.pendingApprovals.map(\.id) == ["a1"])

        let superseded = ThreadDetail(
            thread: thread,
            turns: [
                makeTurn(id: "t1", status: "running", approvals: [firstPending]),
                makeTurn(id: "t2", status: "running", approvals: [latestPending]),
            ])
        #expect(superseded.pendingApprovals.map(\.id) == ["a2"])
        #expect(superseded.pendingApprovals(for: superseded.turns[0]).isEmpty)
        #expect(superseded.pendingApprovals(for: superseded.turns[1]).map(\.id) == ["a2"])
    }

    @Test func questionsStayOpenAfterTheirTurnEnds() {
        let question = makeApproval(id: "q1", turnId: "t1", kind: "question")
        let asked = makeTurn(id: "t1", status: "completed", approvals: [question])
        let ended = ThreadDetail(thread: makeThread(), turns: [asked])
        #expect(ended.pendingApprovals.map(\.id) == ["q1"])

        let later = ThreadDetail(
            thread: makeThread(),
            turns: [asked, makeTurn(id: "t2", status: "completed", approvals: [])])
        #expect(later.pendingApprovals.map(\.id) == ["q1"])
        #expect(later.pendingApprovals(for: asked).map(\.id) == ["q1"])
    }

    @Test func sendTurnClearsPendingApprovalsOnEarlierTurns() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let before = try #require(store.threadDetails[id]?.detail)
        let pending = try #require(before.turns.first?.approvals.first)
        let started = ThreadTurn(
            id: "turn-new", threadId: id, userMessage: "Next", status: "running",
            startedAt: before.thread.updatedAt, modelSelection: before.thread.modelSelection)
        let data = try JSONEncoder().encode(started)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in HTTPResponseData(statusCode: 200, data: data) })

        let outcome = try await store.sendTurn(threadId: id, prompt: "Next")

        guard case .started = outcome else {
            Issue.record("Expected a started turn")
            return
        }
        let after = try #require(store.threadDetails[id]?.detail)
        let earlier = try #require(after.turns.first { $0.id == pending.turnId })
        #expect(!earlier.approvals.contains { $0.isPending })
        #expect(!after.turns.flatMap(\.approvals).contains { $0.isPending })
        #expect(after.turns.contains { $0.id == started.id })
    }

    @Test func reconnectEnvironmentDropsCachedClientAndRecoversDirectRoute() async throws {
        let env = makeEnvironment(reachability: "http://lan.invalid")
        let workspaceData = try JSONEncoder().encode(WorkspaceSnapshot())
        let listData = try JSONEncoder().encode(EnvironmentListResponse(environments: [env]))
        let thread = makeThread()
        let freshDetail = ThreadDetail(
            thread: thread,
            turns: [
                ThreadTurn(
                    id: "turn-1", threadId: thread.id, userMessage: "Hi", assistantMessage: "fresh",
                    status: "completed", startedAt: "", modelSelection: model)
            ])
        let detailData = try JSONEncoder().encode(freshDetail)

        actor Harness {
            var directHealthy = false
            var listCalls = 0
            func setDirectHealthy(_ healthy: Bool) { directHealthy = healthy }
            func directIsHealthy() -> Bool { directHealthy }
            func recordListCall() { listCalls += 1 }
            func listCallCount() -> Int { listCalls }
        }
        let harness = Harness()
        let transport = MockTransport { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            if host == "connect.invalid", path == "/v1/environments" {
                await harness.recordListCall()
                return HTTPResponseData(statusCode: 200, data: listData)
            }
            if host == "lan.invalid", path == "/api/health" {
                if await harness.directIsHealthy() {
                    return HTTPResponseData(statusCode: 200, data: Data())
                }
                throw URLError(.cannotConnectToHost)
            }
            if host == "connect.invalid", path.hasSuffix("/proxy/api/health") {
                return HTTPResponseData(statusCode: 200, data: Data())
            }
            if host == "lan.invalid", path == "/api/workspace" {
                return HTTPResponseData(statusCode: 200, data: workspaceData)
            }
            if host == "lan.invalid", path == "/api/threads/thread-1" {
                return HTTPResponseData(statusCode: 200, data: detailData)
            }
            if host == "connect.invalid", path.hasSuffix("/proxy/api/workspace") {
                return HTTPResponseData(statusCode: 200, data: workspaceData)
            }
            if host == "connect.invalid", path.hasSuffix("/proxy/api/threads/thread-1") {
                return HTTPResponseData(statusCode: 200, data: detailData)
            }
            return HTTPResponseData(statusCode: 404, data: Data())
        }

        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        let user = CloudUser(id: "user", login: "user", createdAt: "2026-12-14")
        store.auth = .signedIn(user: user, sessionToken: "test", connectURL: "https://connect.invalid")
        store.environments = [env]
        store.activeEnvironmentId = env.id
        var state = store.makeConnectionState(for: env, workspace: nil)
        state.transport = TransportTelemetry(
            route: .offline, directURL: env.reachability, relayAvailable: true, lastError: "stale")
        state.lastError = "stale"
        store.connections[env.id] = state
        let deadClient = EnvironmentClient(
            baseURL: "https://dead.invalid", authToken: nil, transport: transport)
        store.envClients[env.id] = deadClient
        store.threadDetails["thread-1"] = ThreadDetailState(
            detail: nil, loading: false, error: "stale", streaming: nil)
        store.openThreadId = "thread-1"

        let connect = ConnectClient(baseURL: "https://connect.invalid", transport: transport)
        let poisoned = await store.racer.race(
            environment: env, connectClient: connect, sessionToken: "test")
        #expect(poisoned.route == .relay)
        await harness.setDirectHealthy(true)

        await store.reconnectEnvironment(env.id)

        #expect(store.envClients[env.id] !== deadClient)
        #expect(store.envClients[env.id]?.baseURL == "http://lan.invalid")
        #expect(store.connections[env.id]?.transport.route == .direct)
        #expect(store.connections[env.id]?.lastError == nil)
        #expect(store.connections[env.id]?.workspace != nil)
        #expect(store.threadDetails["thread-1"]?.detail?.turns.first?.assistantMessage == "fresh")
        #expect(await harness.listCallCount() >= 1)
    }

    @Test func reconnectAllRefreshesClientsWorkspacesAndOpenThread() async throws {
        let env = makeEnvironment(reachability: "http://lan.invalid")
        let workspaceData = try JSONEncoder().encode(WorkspaceSnapshot())
        let listData = try JSONEncoder().encode(EnvironmentListResponse(environments: [env]))
        let thread = makeThread()
        let freshDetail = ThreadDetail(
            thread: thread,
            turns: [
                ThreadTurn(
                    id: "turn-1", threadId: thread.id, userMessage: "Hi", assistantMessage: "fresh",
                    status: "completed", startedAt: "", modelSelection: model)
            ])
        let detailData = try JSONEncoder().encode(freshDetail)
        let settingsData = try JSONEncoder().encode(
            SettingsSnapshot(version: 1, settings: SyncedSettings(), updatedAt: nil))
        let projectsData = Data(#"{"projects":[]}"#.utf8)

        actor Counter {
            var listCalls = 0
            func record() { listCalls += 1 }
            func count() -> Int { listCalls }
        }
        let counter = Counter()
        let transport = MockTransport { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            if host == "connect.invalid" {
                switch path {
                case "/v1/environments":
                    await counter.record()
                    return HTTPResponseData(statusCode: 200, data: listData)
                case "/v1/settings":
                    return HTTPResponseData(statusCode: 200, data: settingsData)
                case "/v1/projects":
                    return HTTPResponseData(statusCode: 200, data: projectsData)
                default:
                    break
                }
                if path.hasSuffix("/proxy/api/health") {
                    return HTTPResponseData(statusCode: 200, data: Data())
                }
                if path.hasSuffix("/proxy/api/workspace") {
                    return HTTPResponseData(statusCode: 200, data: workspaceData)
                }
                if path.hasSuffix("/proxy/api/threads/thread-1") {
                    return HTTPResponseData(statusCode: 200, data: detailData)
                }
            }
            if host == "lan.invalid", path == "/api/health" {
                return HTTPResponseData(statusCode: 200, data: Data())
            }
            if host == "lan.invalid", path == "/api/workspace" {
                return HTTPResponseData(statusCode: 200, data: workspaceData)
            }
            if host == "lan.invalid", path == "/api/threads/thread-1" {
                return HTTPResponseData(statusCode: 200, data: detailData)
            }
            return HTTPResponseData(statusCode: 404, data: Data())
        }

        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        let user = CloudUser(id: "user", login: "user", createdAt: "2026-12-14")
        store.auth = .signedIn(user: user, sessionToken: "test", connectURL: "https://connect.invalid")
        store.environments = [env]
        store.activeEnvironmentId = env.id
        store.connections[env.id] = store.makeConnectionState(for: env, workspace: nil)
        let deadClient = EnvironmentClient(
            baseURL: "https://dead.invalid", authToken: nil, transport: transport)
        store.envClients[env.id] = deadClient
        store.threadDetails["thread-1"] = ThreadDetailState(
            detail: nil, loading: false, error: "stale", streaming: nil)
        store.openThreadId = "thread-1"

        await store.reconnectAll()

        #expect(store.envClients[env.id] !== deadClient)
        #expect(store.connections[env.id]?.lastError == nil)
        #expect(store.connections[env.id]?.workspace != nil)
        #expect(store.threadDetails["thread-1"]?.detail?.turns.first?.assistantMessage == "fresh")
        #expect(await counter.count() >= 1)
    }

    @Test func injectedPathMonitorTriggersReconnect() async throws {
        let env = makeEnvironment(reachability: "http://lan.invalid")
        let listData = try JSONEncoder().encode(EnvironmentListResponse(environments: [env]))
        let workspaceData = try JSONEncoder().encode(WorkspaceSnapshot())
        let monitor = FakePathMonitor()
        let transport = MockTransport { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            if host == "connect.invalid", path == "/v1/environments" {
                return HTTPResponseData(statusCode: 200, data: listData)
            }
            if host == "connect.invalid", path == "/v1/projects" {
                return HTTPResponseData(statusCode: 200, data: Data(#"{"projects":[]}"#.utf8))
            }
            if path.hasSuffix("/proxy/api/health") || (host == "lan.invalid" && path == "/api/health") {
                return HTTPResponseData(statusCode: 200, data: Data())
            }
            if path.hasSuffix("/proxy/api/workspace") || (host == "lan.invalid" && path == "/api/workspace") {
                return HTTPResponseData(statusCode: 200, data: workspaceData)
            }
            return HTTPResponseData(statusCode: 404, data: Data())
        }
        let store = ScuttleStore(
            cache: MemoryCache(), httpTransport: transport, enableSockets: false, pathMonitor: monitor)
        let user = CloudUser(id: "user", login: "user", createdAt: "2026-12-14")
        store.auth = .signedIn(user: user, sessionToken: "test", connectURL: "https://connect.invalid")
        store.environments = [env]
        store.activeEnvironmentId = env.id
        store.connections[env.id] = store.makeConnectionState(for: env, workspace: nil)
        let deadClient = EnvironmentClient(
            baseURL: "https://dead.invalid", authToken: nil, transport: transport)
        store.envClients[env.id] = deadClient

        monitor.fire()

        var recovered = false
        for _ in 0..<100 {
            if store.envClients[env.id] !== deadClient, store.connections[env.id]?.workspace != nil {
                recovered = true
                break
            }
            try? await Task.sleep(for: .milliseconds(10))
        }
        #expect(recovered)
        monitor.cancel()
    }
}
