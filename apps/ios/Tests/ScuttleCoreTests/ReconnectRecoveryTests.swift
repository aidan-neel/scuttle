import Foundation
import Testing
@testable import ScuttleCore

private final class RecoveryPathMonitor: NetworkPathMonitoring, @unchecked Sendable {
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

private actor RecoveryGate {
    private var healthy = false
    private var requests = 0

    func isHealthy() -> Bool { healthy }
    func setHealthy(_ value: Bool) { healthy = value }
    func recordRequest() { requests += 1 }
    func requestCount() -> Int { requests }
}

@MainActor
struct ReconnectRecoveryTests {
    private let model = ModelSelection(providerId: "p", providerKind: "test", model: "m")

    private func makeEnvironment() -> LinkedEnvironment {
        LinkedEnvironment(
            id: "env-1", name: "PC", hostname: "pc", os: "linux", arch: "x64",
            scuttleVersion: "0.7.1", status: "online", localServer: "up", createdAt: "",
            reachability: "http://lan.invalid", relayConnected: true)
    }

    private func makeTransport(gate: RecoveryGate) throws -> MockTransport {
        let env = makeEnvironment()
        let listData = try JSONEncoder().encode(EnvironmentListResponse(environments: [env]))
        let workspaceData = try JSONEncoder().encode(WorkspaceSnapshot())
        let settingsData = try JSONEncoder().encode(
            SettingsSnapshot(version: 1, settings: SyncedSettings(), updatedAt: nil))
        let projectsData = Data(#"{"projects":[]}"#.utf8)
        return MockTransport { request in
            await gate.recordRequest()
            let healthy = await gate.isHealthy()
            guard healthy else { throw URLError(.networkConnectionLost) }
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            if host == "connect.invalid" {
                switch path {
                case "/v1/environments":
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
            }
            if host == "lan.invalid", path == "/api/health" {
                return HTTPResponseData(statusCode: 200, data: Data())
            }
            if host == "lan.invalid", path == "/api/workspace" {
                return HTTPResponseData(statusCode: 200, data: workspaceData)
            }
            return HTTPResponseData(statusCode: 404, data: Data())
        }
    }

    private func makeStore(
        transport: MockTransport,
        monitor: (any NetworkPathMonitoring)? = nil
    ) -> ScuttleStore {
        let store = ScuttleStore(
            cache: MemoryCache(),
            httpTransport: transport,
            enableSockets: false,
            pathMonitor: monitor,
            reconnectDelays: [.milliseconds(15), .milliseconds(30), .milliseconds(60)]
        )
        let env = makeEnvironment()
        let user = CloudUser(id: "user", login: "user", createdAt: "2026-12-14")
        store.auth = .signedIn(user: user, sessionToken: "test", connectURL: "https://connect.invalid")
        store.environments = [env]
        store.activeEnvironmentId = env.id
        store.connections[env.id] = store.makeConnectionState(for: env, workspace: nil)
        return store
    }

    private func waitUntil(
        timeoutMs: Int = 2000,
        _ condition: @MainActor () -> Bool
    ) async -> Bool {
        let steps = timeoutMs / 10
        for _ in 0..<steps {
            if condition() { return true }
            try? await Task.sleep(for: .milliseconds(10))
        }
        return condition()
    }

    @Test func reconnectAllRetriesTransientFailureUntilRecovered() async throws {
        let gate = RecoveryGate()
        let transport = try makeTransport(gate: gate)
        let store = makeStore(transport: transport)
        let env = makeEnvironment()

        await store.reconnectAll()

        #expect(store.connections[env.id]?.workspace == nil)
        #expect(store.connections[env.id]?.lastError != nil)
        await gate.setHealthy(true)

        let recovered = await waitUntil {
            store.connections[env.id]?.workspace != nil
                && store.connections[env.id]?.lastError == nil
                && store.envClients[env.id] != nil
                && store.environmentsError == nil
        }
        #expect(recovered)
    }

    @Test func handleBecameActiveRetriesTransientFailureUntilRecovered() async throws {
        let gate = RecoveryGate()
        let transport = try makeTransport(gate: gate)
        let store = makeStore(transport: transport)
        let env = makeEnvironment()

        await store.handleBecameActive()

        #expect(store.connections[env.id]?.workspace == nil)
        await gate.setHealthy(true)

        let recovered = await waitUntil {
            store.connections[env.id]?.workspace != nil && store.envClients[env.id] != nil
        }
        #expect(recovered)
    }

    @Test func overlappingForegroundAndPathTriggersCoalesceIntoOneReconnect() async throws {
        let env = makeEnvironment()
        let listData = try JSONEncoder().encode(EnvironmentListResponse(environments: [env]))
        let workspaceData = try JSONEncoder().encode(WorkspaceSnapshot())
        let settingsData = try JSONEncoder().encode(
            SettingsSnapshot(version: 1, settings: SyncedSettings(), updatedAt: nil))
        let projectsData = Data(#"{"projects":[]}"#.utf8)
        actor CallLog {
            var listCalls = 0
            func recordList() { listCalls += 1 }
            func count() -> Int { listCalls }
        }
        let calls = CallLog()
        let transport = MockTransport { request in
            let host = request.url?.host ?? ""
            let path = request.url?.path ?? ""
            if host == "connect.invalid", path == "/v1/environments" {
                await calls.recordList()
                try await Task.sleep(for: .milliseconds(150))
                return HTTPResponseData(statusCode: 200, data: listData)
            }
            if host == "connect.invalid", path == "/v1/settings" {
                return HTTPResponseData(statusCode: 200, data: settingsData)
            }
            if host == "connect.invalid", path == "/v1/projects" {
                return HTTPResponseData(statusCode: 200, data: projectsData)
            }
            if path.hasSuffix("/proxy/api/health") || (host == "lan.invalid" && path == "/api/health") {
                return HTTPResponseData(statusCode: 200, data: Data())
            }
            if path.hasSuffix("/proxy/api/workspace")
                || (host == "lan.invalid" && path == "/api/workspace")
            {
                return HTTPResponseData(statusCode: 200, data: workspaceData)
            }
            return HTTPResponseData(statusCode: 404, data: Data())
        }
        let monitor = RecoveryPathMonitor()
        let store = makeStore(transport: transport, monitor: monitor)

        let foreground = Task { @MainActor in
            await store.handleBecameActive()
        }
        try await Task.sleep(for: .milliseconds(15))
        monitor.fire()
        await foreground.value
        try await Task.sleep(for: .milliseconds(80))

        #expect(await calls.count() == 1)
        #expect(store.connections[env.id]?.workspace != nil)
        monitor.cancel()
    }

    @Test func enteringBackgroundPausesAutomaticReconnectRetry() async throws {
        let gate = RecoveryGate()
        let transport = try makeTransport(gate: gate)
        let store = makeStore(transport: transport)

        await store.reconnectAll()
        await store.handleEnteredBackground()
        let requestsAtBackground = await gate.requestCount()

        try await Task.sleep(for: .milliseconds(120))
        #expect(await gate.requestCount() == requestsAtBackground)
    }

    @Test func socketReconnectResyncsWorkspace() async throws {
        let gate = RecoveryGate()
        await gate.setHealthy(true)
        let transport = try makeTransport(gate: gate)
        let store = makeStore(transport: transport)
        let env = makeEnvironment()
        store.openThreadId = nil

        await store.handleSocketStatus(environmentId: env.id, connected: true, attempt: 0)

        let synced = await waitUntil {
            store.connections[env.id]?.workspace != nil && store.envClients[env.id] != nil
        }
        #expect(synced)
    }

    @Test func webSocketReconnectAndSuspendKeepEntriesAlive() async throws {
        let ws = WebSocketManager(
            onEvent: { _, _ in },
            onStatus: { _, _, _ in }
        )
        await ws.ensureConnected(environmentId: "env") { nil }
        try await Task.sleep(for: .milliseconds(20))
        let firstGeneration = await ws.connectionGeneration(for: "env")
        #expect(firstGeneration != nil)

        await ws.reconnect(environmentId: "env")
        let secondGeneration = await ws.connectionGeneration(for: "env")
        #expect(secondGeneration != nil)
        #expect(secondGeneration != firstGeneration)

        await ws.suspendAll()
        let suspendedGeneration = await ws.connectionGeneration(for: "env")
        #expect(suspendedGeneration != nil)

        await ws.disconnectAll()
        let removedGeneration = await ws.connectionGeneration(for: "env")
        #expect(removedGeneration == nil)
    }
}
