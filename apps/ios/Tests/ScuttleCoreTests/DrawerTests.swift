import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct DrawerTests {
    @Test func needsYouTracksPendingInputAndIgnoresAgentNotifications() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        var thread = try #require(store.activeWorkspace.threads.first)
        let bot = AgentItem(id: "bot", name: "Test", threadId: thread.id, needsAttention: true)
        let index = DrawerIndex(store: store, prefs: WorkspacePreferences(store, snapshot: true), query: "", scope: .needsYou)

        thread.status = .idle
        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [bot])
        #expect(index.bots.isEmpty)

        thread.status = .needsInput(approvalId: "question")
        store.applyEventToWorkspace(envId: env, event: .threadUpserted(thread))
        #expect(index.bots.map(\.bot.id) == ["bot"])

        thread.status = .running(startedAt: "2026-12-14", phase: "working")
        store.applyEventToWorkspace(envId: env, event: .threadUpserted(thread))
        #expect(index.bots.isEmpty)
    }

    @Test func workersStayOutOfTheDrawerAndRemainReachableBySearch() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        let model = try #require(store.activeWorkspace.threads.first?.modelSelection)
        let worker = ThreadItem(
            id: "child", worker: .init(parentThreadId: "root", title: "Review changes"),
            projectId: "p", projectName: "Project", title: "Child", modelSelection: model,
            unreadAt: "now", createdAt: "", updatedAt: "")
        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [worker])
        let prefs = WorkspacePreferences(store, snapshot: true)
        #expect(DrawerIndex(store: store, prefs: prefs, query: "", scope: .all).threads.isEmpty)
        #expect(DrawerIndex(store: store, prefs: prefs, query: "Review", scope: .all).threads.first?.thread.id == worker.id)
    }

    @Test func deleteUpdatesOnlyTheOwningMachine() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let current = store.activeEnvironmentId
        let thread = try #require(store.activeWorkspace.threads.first)
        store.connections["env-pc"]?.workspace = WorkspaceSnapshot(threads: [thread])
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://pc.invalid", authToken: nil,
            transport: MockTransport { request in
                #expect(request.httpMethod == "DELETE")
                #expect(request.url?.path == "/api/threads/\(thread.id)")
                return HTTPResponseData(statusCode: 204, data: Data())
            })

        try await store.deleteThread(id: thread.id, environmentId: "env-pc")

        #expect(store.activeEnvironmentId == current)
        #expect(store.connections["env-pc"]?.workspace?.threads.isEmpty == true)
        #expect(store.activeWorkspace.threads.contains(thread))
    }
}
