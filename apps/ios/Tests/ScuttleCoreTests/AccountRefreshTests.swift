import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct AccountRefreshTests {
    private func signedIn(_ transport: MockTransport) -> ScuttleStore {
        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        let user = CloudUser(id: "user", login: "user", createdAt: "2026-12-14")
        store.auth = .signedIn(user: user, sessionToken: "test", connectURL: "https://connect.invalid")
        return store
    }

    @Test func cancellingABackgroundRefreshDoesNotReportAConnectionFailure() async {
        let store = signedIn(MockTransport { _ in throw URLError(.cancelled) })
        let refresh = Task { await store.refreshEnvironments(background: true) }
        refresh.cancel()
        await refresh.value

        #expect(store.environmentsError == nil)
        #expect(!store.environmentsLoading)
    }

    @Test func cancellingAWorkspaceRefreshKeepsTheCachedRouteAndWorkspace() async throws {
        let transport = MockTransport { _ in throw URLError(.cancelled) }
        let store = signedIn(transport)
        let sample = PreviewFixtures.makePopulatedStore()
        let env = try #require(sample.activeEnvironment)
        let state = try #require(sample.activeConnection)
        store.environments = [env]
        store.connections[env.id] = state
        let client = EnvironmentClient(baseURL: "https://pc.invalid", authToken: nil, transport: transport)
        store.envClients[env.id] = client

        let refresh = Task { await store.refreshWorkspace(for: env) }
        refresh.cancel()
        _ = await refresh.value

        #expect(store.connections[env.id] == state)
        #expect(store.envClients[env.id] === client)
    }

    @Test func refreshShowsBotsAndThreadsFromAnotherMachineWhenHomeHasNoTunnel() async throws {
        let home = LinkedEnvironment(
            id: "home", name: "Home", hostname: "linux", os: "linux", arch: "x64",
            scuttleVersion: "0.6.5", status: "online", localServer: "up", createdAt: "", relayConnected: false)
        let pc = LinkedEnvironment(
            id: "pc", name: "PC", hostname: "pc", os: "win32", arch: "x64",
            scuttleVersion: "0.7.1", status: "online", localServer: "up", createdAt: "", relayConnected: true)
        let list = try JSONEncoder().encode(EnvironmentListResponse(environments: [home, pc]))
        let workspace = try JSONEncoder().encode(PreviewFixtures.makePopulatedStore().activeWorkspace)
        let transport = MockTransport { request in
            #expect(request.url?.host == "connect.invalid")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer test")
            switch request.url?.path {
            case "/v1/environments": return HTTPResponseData(statusCode: 200, data: list)
            case "/v1/environments/pc/proxy/api/health": return HTTPResponseData(statusCode: 200, data: Data())
            case "/v1/environments/pc/proxy/api/workspace": return HTTPResponseData(statusCode: 200, data: workspace)
            default: return HTTPResponseData(statusCode: 503, data: Data())
            }
        }
        let store = signedIn(transport)
        await store.refreshEnvironments()

        #expect(store.activeEnvironmentId == "pc")
        #expect(store.connections["home"]?.lastError?.contains("relay") == true)
        let index = DrawerIndex(store: store, prefs: WorkspacePreferences(store, snapshot: true), query: "", scope: .all)
        #expect(!index.bots.isEmpty)
        #expect(!index.threads.isEmpty)
    }

    @Test func aStaleDirectRouteRetriesWorkspaceOverConnect() async throws {
        let env = LinkedEnvironment(
            id: "pc", name: "PC", hostname: "pc", os: "win32", arch: "x64",
            scuttleVersion: "0.7.1", status: "online", localServer: "up", createdAt: "",
            reachability: "http://lan.invalid", relayConnected: true)
        let transport = MockTransport { request in
            if request.url?.host == "lan.invalid" { throw URLError(.cannotConnectToHost) }
            let json = #"{"projects":[],"threads":[],"agents":[{"id":"a","name":"Bot","primaryThreadId":"t"}],"providers":[]}"#
            return HTTPResponseData(statusCode: 200, data: Data(json.utf8))
        }
        let store = signedIn(transport)
        store.environments = [env]
        var state = store.makeConnectionState(for: env, workspace: nil)
        state.transport = TransportTelemetry(route: .direct, baseURL: env.reachability)
        store.connections[env.id] = state
        store.envClients[env.id] = EnvironmentClient(baseURL: "http://lan.invalid", authToken: nil, transport: transport)

        await store.refreshWorkspace(for: env)

        #expect(store.connections[env.id]?.transport.route == .relay)
        #expect(store.connections[env.id]?.workspace?.agents.first?.threadId == "t")
    }

    @Test func localNotificationEditPreservesConcurrentDesktopSettings() async throws {
        actor Server {
            var writes = 0

            func reply(_ request: URLRequest) throws -> HTTPResponseData {
                if request.httpMethod == "PUT" {
                    writes += 1
                    if writes == 1 { return HTTPResponseData(statusCode: 409, data: Data()) }
                    let data = try #require(request.httpBody)
                    let saved = try JSONDecoder().decode(Put.self, from: data)
                    #expect(saved.settings.theme == "nord")
                    #expect(saved.settings.sansFont == "geist")
                    #expect(saved.settings.favoriteModels == ["provider::model"])
                    #expect(saved.settings.notifyOnTurnComplete == false)
                    return HTTPResponseData(statusCode: 200, data: try JSONEncoder().encode(
                        SettingsSnapshot(version: 4, settings: saved.settings, updatedAt: nil)))
                }
                let remote = SyncedSettings(theme: "nord", sansFont: "geist", favoriteModels: ["provider::model"])
                let data = try JSONEncoder().encode(SettingsSnapshot(version: 2 + writes, settings: remote, updatedAt: nil))
                return HTTPResponseData(statusCode: 200, data: data)
            }
        }
        let server = Server()
        let store = signedIn(MockTransport { try await server.reply($0) })
        store.updatePreferences { $0.notifyOnTurnComplete = false }

        await store.syncSettingsNow()
        while store.settingsSyncing { await Task.yield() }

        #expect(await server.writes == 2)
        #expect(store.preferences.theme == .nord)
        #expect(!store.preferences.notifyOnTurnComplete)
        #expect(store.settingsSyncError == nil)
    }

    private struct Put: Decodable {
        let settings: SyncedSettings
    }
}
