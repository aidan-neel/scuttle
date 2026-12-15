import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct ProviderCatalogTests {
    @Test func pooledRowsCountOnlyDistinctReadyModelsAndKeepAllSetupTargets() throws {
        let targets = ["one", "two", "three"].map { id in
            WorkspacePool.Target(id: id, name: id, workspace: WorkspaceSnapshot(providers: [
                ProviderSnapshot(id: "codex", kind: "codex", enabled: id != "one",
                                 models: [.init(id: "shared"), .init(id: id)]),
                ProviderSnapshot(id: "acp", kind: "acp", status: "unauthenticated")
            ]))
        }
        let catalog = ProviderCatalog(targets)

        #expect(catalog.rows.count == 2)
        let row = try #require(catalog.rows.first { $0.id.provider == "codex" })
        #expect(row.modelCount == 3)
        #expect(row.hosts.count == 3)
        #expect(row.primary.environmentId == "two")
        #expect(catalog.readyCount == 1)
    }

    @Test func disablingAProviderDoesNotChangeTheCurrentMachine() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let current = store.activeEnvironmentId
        let original = store.activeWorkspace.providers
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://pc.invalid", authToken: nil,
            transport: MockTransport { request in
                #expect(request.url?.path == "/api/providers/codex")
                #expect(request.httpMethod == "PATCH")
                let response = #"{"id":"codex","kind":"codex","enabled":false}"#
                return HTTPResponseData(statusCode: 200, data: Data(response.utf8))
            })

        _ = try await store.updateProvider(id: "codex", patch: .init(enabled: false), environmentId: "env-pc")

        #expect(store.activeEnvironmentId == current)
        #expect(store.activeWorkspace.providers == original)
        let providers = store.connections["env-pc"]?.workspace?.providers
        #expect(providers?.first { $0.id == "codex" }?.enabled == false)
    }
}
