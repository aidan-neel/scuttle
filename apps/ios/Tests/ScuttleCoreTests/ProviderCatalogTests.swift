import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct ProviderCatalogTests {
    @Test func changingProjectKeepsTheModelAndEffortOnlyWhenSupported() throws {
        let model = ProviderModelInfo(id: "shared", efforts: ["high", "xhigh"], defaultEffort: "high")
        let source = WorkspaceSnapshot(providers: [ProviderSnapshot(id: "one", kind: "codex", models: [model])])
        let choice = try #require(source.modelChoices.first)
        let compatible = try #require(choice.inProject(source, effort: "xhigh"))
        #expect(compatible.selection.effort == "xhigh")

        let limited = ProviderModelInfo(id: "shared", label: "Local", efforts: ["low"], defaultEffort: "low")
        let destination = WorkspaceSnapshot(providers: [ProviderSnapshot(id: "one", kind: "codex", models: [limited])])
        let fallback = try #require(choice.inProject(destination, effort: "xhigh"))
        #expect(fallback.label == "Local")
        #expect(fallback.selection.effort == "low")

        let different = WorkspaceSnapshot(providers: [ProviderSnapshot(id: "one", kind: "other", models: [model])])
        #expect(choice.inProject(different, effort: "high") == nil)
        #expect(choice.inProject(WorkspaceSnapshot(), effort: "high") == nil)
    }

    @Test func cursorCatalogUsesGrokBuildUnlessTheInstanceIsNamed() {
        let workspace = WorkspaceSnapshot(providers: [
            ProviderSnapshot(id: "cursor", kind: "cursor"),
            ProviderSnapshot(id: "cursor-work", kind: "cursor", name: "Work")
        ])
        let catalog = ProviderCatalog([WorkspacePool.Target(id: "pc", name: "PC", workspace: workspace)])

        #expect(catalog.rows.map { $0.primary.provider.displayName } == ["Grok Build", "Work"])
        #expect(ProviderCatalog.brandName(for: "cursor") == "Grok Build")
    }

    @Test func devinCatalogPreservesInstanceNamesAndFallsBackToTheBrand() {
        let workspace = WorkspaceSnapshot(providers: [
            ProviderSnapshot(id: "devin", kind: "devin"),
            ProviderSnapshot(id: "devin-team", kind: "devin", name: "Team Devin")
        ])
        let catalog = ProviderCatalog([WorkspacePool.Target(id: "pc", name: "PC", workspace: workspace)])

        #expect(catalog.rows.map { $0.primary.provider.displayName } == ["Devin", "Team Devin"])
    }

    @Test func mistralVibeCatalogPreservesInstanceNamesAndFallsBackToTheBrand() {
        let workspace = WorkspaceSnapshot(providers: [
            ProviderSnapshot(id: "mistral-vibe", kind: "mistral-vibe"),
            ProviderSnapshot(id: "mistral-vibe-work", kind: "mistral-vibe", name: "Work Vibe")
        ])
        let catalog = ProviderCatalog([WorkspacePool.Target(id: "pc", name: "PC", workspace: workspace)])

        #expect(catalog.rows.map { $0.primary.provider.displayName } == ["Mistral Vibe", "Work Vibe"])
        #expect(ProviderCatalog.brandName(for: "mistral-vibe") == "Mistral Vibe")
    }

    @Test func pooledRowsCountOnlyDistinctReadyModelsAndKeepAllSetupTargets() throws {
        let targets = ["one", "two", "three"].map { id in
            WorkspacePool.Target(id: id, name: id, workspace: WorkspaceSnapshot(providers: [
                ProviderSnapshot(id: "codex", kind: "codex", enabled: id != "one",
                                 models: [.init(id: "shared"), .init(id: id)]),
                ProviderSnapshot(id: "antigravity", kind: "antigravity", status: "unauthenticated")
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
