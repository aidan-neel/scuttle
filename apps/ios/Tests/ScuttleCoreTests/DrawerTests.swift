import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct DrawerTests {
    @Test func drawerResolvesBotThenThreadThenHostAndSearchesNicknames() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let prefs = WorkspacePreferences(store, snapshot: true)
        let remote = try #require(store.environments.first { $0.id == "env-vps" })
        prefs.rename(remote, to: "Build server")
        let binding = EnvironmentBinding(id: remote.id, name: "Old server")
        let model = try #require(store.activeWorkspace.threads.first?.modelSelection)
        let thread = ThreadItem(
            id: "chat", projectId: "p", projectName: "Tools", title: "Chat",
            modelSelection: model, environment: binding, createdAt: "", updatedAt: "")
        let host = "env-mini"
        store.connections["env-pc"]?.workspace = nil
        store.connections[host]?.workspace = WorkspaceSnapshot(threads: [thread])
        let search = DrawerIndex(store: store, prefs: prefs, query: "Build server", scope: .all)
        #expect(search.threads.first?.machineOnline == false)
        #expect(search.threads.first?.machineName == "Build server")

        let bot = AgentItem(id: "bot", name: "Helper", threadId: thread.id)
        store.applyEventToWorkspace(envId: host, event: .agentUpserted(bot))
        #expect(search.bots.first?.envId == host)
        #expect(search.bots.first?.machineOnline == false)

        let boundBot = AgentItem(
            id: bot.id, name: bot.name, threadId: thread.id, environment: .init(id: "env-pc", name: "Old PC"))
        store.applyEventToWorkspace(envId: host, event: .agentUpserted(boundBot))
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all)
        #expect(index.bots.first?.machineName == "Workstation")
        #expect(index.bots.first?.machineOnline == true)

        store.connections[host]?.workspace = WorkspaceSnapshot(agents: [bot])
        #expect(index.bots.first?.machineName == "Mac mini")
    }

    @Test func workerBackSwipeRequiresCommitmentAcrossTheWholeScreen() {
        #expect(!WorkerSwipe.shouldPop(distance: 99, projected: 142, width: 402))
        #expect(!WorkerSwipe.shouldPop(distance: 30, projected: 350, width: 402))
        #expect(!WorkerSwipe.shouldPop(distance: 238, projected: 105, width: 402))
        #expect(WorkerSwipe.shouldPop(distance: 96, projected: 290, width: 402))
        #expect(WorkerSwipe.shouldPop(distance: 230, projected: 238, width: 402))
    }

    @Test func needsYouTracksPendingInputAndAgentAttention() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        var thread = try #require(store.activeWorkspace.threads.first)
        let bot = AgentItem(id: "bot", name: "Test", threadId: thread.id, needsAttention: true)
        let quiet = AgentItem(id: "quiet", name: "Quiet", threadId: thread.id)
        let index = DrawerIndex(store: store, prefs: WorkspacePreferences(store, snapshot: true), query: "", scope: .needsYou)

        thread.status = .idle
        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [bot, quiet])
        #expect(index.bots.map(\.bot.id) == ["bot"])

        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [quiet])
        #expect(index.bots.isEmpty)

        thread.status = .needsInput(approvalId: "question")
        store.applyEventToWorkspace(envId: env, event: .threadUpserted(thread))
        #expect(index.bots.map(\.bot.id) == ["quiet"])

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

    @Test func pinnedAndRecentThreadsKeepTheirOrderWhenTimestampsMatch() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        let model = try #require(store.activeWorkspace.threads.first?.modelSelection)
        let stamp = "2026-12-15T12:00:00Z"
        let threads = (0..<8).map { number in
            ThreadItem(
                id: "thread-\(number)", projectId: "p", projectName: "Project", title: "Chat",
                modelSelection: model, pinnedAt: number.isMultiple(of: 2) ? stamp : nil,
                createdAt: stamp, updatedAt: stamp)
        }
        let prefs = WorkspacePreferences(store, snapshot: true)
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all)
        let expected = [0, 2, 4, 6, 1, 3, 5, 7].map { "thread-\($0)" }

        for order in [threads, Array(threads.reversed())] {
            store.connections[env]?.workspace = WorkspaceSnapshot(threads: order)
            #expect(index.threads.map(\.thread.id) == expected)
        }
    }

    @Test func botsWithEqualTimestampsKeepTheirOrderWhenOpeningAChat() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        let bots = (0..<8).map { AgentItem(id: "bot-\($0)", name: "Bot", threadId: "chat-\($0)") }
        store.connections[env]?.workspace = WorkspaceSnapshot(agents: bots)
        let index = DrawerIndex(store: store, prefs: WorkspacePreferences(store, snapshot: true), query: "", scope: .all)

        #expect(index.bots.map(\.bot.id) == bots.map(\.id))
        store.applyEventToWorkspace(envId: env, event: .agentUpserted(bots[3]))
        #expect(index.bots.map(\.bot.id) == bots.map(\.id))
    }

    @Test func switchingMachinesKeepsBotsListedEvenWhenTheirChatIsArchived() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let home = try #require(store.activeEnvironmentId)
        let chat = try #require(store.activeWorkspace.threads.first)
        let bot = AgentItem(id: "home", name: "Maple", threadId: chat.id)
        let desktop = AgentItem(id: "desktop", name: "Maple", threadId: "other")
        store.connections[home]?.workspace = WorkspaceSnapshot(threads: [chat], agents: [bot])
        store.connections["env-pc"]?.workspace = WorkspaceSnapshot(agents: [desktop])

        store.activeEnvironmentId = "env-pc"
        let before = DrawerIndex(
            store: store, prefs: WorkspacePreferences(store, snapshot: true),
            query: "", scope: .all, selected: desktop.threadId
        )
        #expect(Set(before.bots.map(\.bot.id)) == ["home", "desktop"])

        store.activeEnvironmentId = home
        let prefs = WorkspacePreferences(store, snapshot: true)
        prefs["archive.\(chat.id)"] = "true"
        let after = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all, selected: "regular")
        #expect(Set(after.bots.map(\.bot.id)) == ["home", "desktop"])
        #expect(after.threads.isEmpty)
    }

    @Test func openBotWinsOverAnotherMachinesCopyAndRemainsVisibleAfterArchiving() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let owner = try #require(store.activeEnvironmentId)
        let thread = try #require(store.activeWorkspace.threads.first)
        let current = AgentItem(id: "shared", name: "Current", threadId: thread.id)
        let copy = AgentItem(id: "shared", name: "Other", threadId: "other", updatedAt: "9999")
        let pinned = AgentItem(id: "pinned", name: "Pinned", threadId: "chat", pinned: true)
        store.connections[owner]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [current, pinned])
        store.connections["env-pc"]?.workspace = WorkspaceSnapshot(agents: [copy])
        let prefs = WorkspacePreferences(store, snapshot: true)
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all, selected: thread.id)

        #expect(index.bots.map(\.bot.name) == ["Pinned", "Current"])
        prefs["archive.\(thread.id)"] = "true"
        #expect(index.bots.first { $0.bot.id == "shared" }?.envId == owner)
        #expect(index.bots.map(\.bot.name) == ["Pinned", "Current"])
        #expect(index.threads.isEmpty)

        let search = DrawerIndex(store: store, prefs: prefs, query: "Pinned", scope: .all, selected: thread.id)
        #expect(search.bots.map(\.bot.name) == ["Pinned"])
        let archived = DrawerIndex(store: store, prefs: prefs, query: "", scope: .archived, selected: thread.id)
        #expect(archived.bots.map(\.bot.name) == ["Current"])
    }

    @Test func createdBotStaysInDrawerWhenWorkspaceRefreshFails() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        let bot = AgentItem(id: "bot-new", name: "Build", threadId: "thread-new")
        let data = try JSONEncoder().encode(bot)
        store.envClients[env] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { request in
                if request.url?.path == "/api/agents", request.httpMethod == "POST" {
                    return HTTPResponseData(statusCode: 201, data: data)
                }
                throw APIError(statusCode: 503, message: "Unavailable")
            })
        let index = DrawerIndex(store: store, prefs: WorkspacePreferences(store, snapshot: true), query: "", scope: .all)
        let previous = Set(index.bots.map(\.bot.id))

        let created = try await store.createAgent(name: bot.name, projectId: "project", environmentId: env)
        #expect(created.threadId == bot.threadId)
        #expect(Set(index.bots.map(\.bot.id)) == previous.union([bot.id]))

        store.applyEventToWorkspace(envId: env, event: .agentUpserted(bot))
        #expect(index.bots.filter { $0.bot.id == bot.id }.count == 1)
        store.applyEventToWorkspace(envId: env, event: .agentDeleted(bot.id))
        #expect(Set(index.bots.map(\.bot.id)) == previous)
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

    @Test func renameAndDeleteBotOnlyMutateItsOwnerAndRemoveThePrimaryChat() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let active = store.activeEnvironmentId
        let thread = try #require(store.activeWorkspace.threads.first)
        let bot = AgentItem(id: "helper", name: "Helper", threadId: thread.id)
        let avatar = BotAvatar(shape: "cloud", color: "blue")
        let edited = AgentItem(id: bot.id, name: "Scout", threadId: thread.id, avatar: avatar)
        let data = try JSONEncoder().encode(edited)
        store.connections["env-pc"]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [bot])
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://pc.invalid", authToken: nil,
            transport: MockTransport { request in
                #expect(request.url?.path == "/api/agents/helper")
                if request.httpMethod == "DELETE" {
                    return HTTPResponseData(statusCode: 204, data: Data())
                }
                #expect(request.httpMethod == "PATCH")
                let body = try #require(request.httpBody)
                let payload = try JSONSerialization.jsonObject(with: body) as? [String: Any]
                #expect(payload?["name"] as? String == "Scout")
                #expect((payload?["avatar"] as? [String: String])?["color"] == "blue")
                #expect(payload?.count == 2)
                return HTTPResponseData(statusCode: 200, data: data)
            })

        try await store.updateAgent(id: bot.id, name: "Scout", avatar: avatar, environmentId: "env-pc")
        #expect(store.connections["env-pc"]?.workspace?.agents == [edited])
        try await store.deleteAgent(bot, environmentId: "env-pc")
        #expect(store.connections["env-pc"]?.workspace?.agents.isEmpty == true)
        #expect(store.connections["env-pc"]?.workspace?.threads.isEmpty == true)
        #expect(store.activeEnvironmentId == active)
        #expect(store.activeWorkspace.threads.contains(thread))
    }

    @Test func renamingAPooledThreadSendsToItsOwner() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let thread = try #require(store.activeWorkspace.threads.first)
        let response = try JSONEncoder().encode(thread)
        store.connections["env-pc"]?.workspace = WorkspaceSnapshot()
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://pc.invalid", authToken: nil,
            transport: MockTransport { request in
                #expect(request.url?.path == "/api/threads/\(thread.id)/rename")
                return HTTPResponseData(statusCode: 200, data: response)
            })

        _ = try await store.renameThread(threadId: thread.id, title: thread.title, environmentId: "env-pc")
        #expect(store.connections["env-pc"]?.workspace?.threads.first?.id == thread.id)
        #expect(store.activeEnvironmentId != "env-pc")
    }

    @Test func clickingABotDoesNotReorderTheListAndSortingUsesLastMessaged() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        let model = try #require(store.activeWorkspace.threads.first?.modelSelection)
        let olderThread = ThreadItem(
            id: "t-old", projectId: "p", projectName: "App", title: "Old",
            modelSelection: model, createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z")
        let newerThread = ThreadItem(
            id: "t-new", projectId: "p", projectName: "App", title: "New",
            modelSelection: model, createdAt: "2026-12-12T00:00:00Z", updatedAt: "2026-12-12T00:00:00Z")
        let olderBot = AgentItem(id: "b-old", name: "Older", threadId: olderThread.id)
        let newerBot = AgentItem(id: "b-new", name: "Newer", threadId: newerThread.id)
        store.connections[env]?.workspace = WorkspaceSnapshot(
            threads: [olderThread, newerThread], agents: [olderBot, newerBot])
        let prefs = WorkspacePreferences(store, snapshot: true)

        let beforeClick = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all, selected: nil)
        let afterClick = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all, selected: olderThread.id)
        #expect(beforeClick.bots.map(\.bot.id) == ["b-new", "b-old"])
        #expect(afterClick.bots.map(\.bot.id) == ["b-new", "b-old"])
    }

    @Test func stabilizedBotOrderHoldsUntilNextOpenWhileRespectingPinsAndNewBots() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        let model = try #require(store.activeWorkspace.threads.first?.modelSelection)
        let t1 = ThreadItem(
            id: "t-1", projectId: "p", projectName: "App", title: "One",
            modelSelection: model, createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-10T00:00:00Z")
        let t2 = ThreadItem(
            id: "t-2", projectId: "p", projectName: "App", title: "Two",
            modelSelection: model, createdAt: "2026-12-12T00:00:00Z", updatedAt: "2026-12-12T00:00:00Z")
        let b1 = AgentItem(id: "b-1", name: "One", threadId: t1.id)
        let b2 = AgentItem(id: "b-2", name: "Two", threadId: t2.id)
        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [t1, t2], agents: [b1, b2])
        let prefs = WorkspacePreferences(store, snapshot: true)
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all)

        let snapshotOrder = index.bots.map(\.id)
        #expect(index.bots.map(\.bot.id) == ["b-2", "b-1"])

        let updatedT1 = ThreadItem(
            id: "t-1", projectId: "p", projectName: "App", title: "One",
            modelSelection: model, createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z")
        store.applyEventToWorkspace(envId: env, event: .threadUpserted(updatedT1))
        #expect(index.bots.map(\.bot.id) == ["b-1", "b-2"])
        #expect(DrawerIndex.stabilized(index.bots, preserving: snapshotOrder).map(\.bot.id) == ["b-2", "b-1"])

        let pinnedB1 = AgentItem(id: "b-1", name: "One", threadId: t1.id, pinned: true)
        store.applyEventToWorkspace(envId: env, event: .agentUpserted(pinnedB1))
        #expect(DrawerIndex.stabilized(index.bots, preserving: snapshotOrder).map(\.bot.id) == ["b-1", "b-2"])

        let created = AgentItem(id: "b-3", name: "Three", threadId: nil, updatedAt: "2026-12-16T00:00:00Z")
        store.applyEventToWorkspace(envId: env, event: .agentUpserted(created))
        #expect(DrawerIndex.stabilized(index.bots, preserving: snapshotOrder).map(\.bot.id) == ["b-1", "b-3", "b-2"])
    }

    @Test func pinningABotSendsPatchAndUpdatesOnlyItsOwningMachine() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let active = store.activeEnvironmentId
        let bot = AgentItem(id: "helper", name: "Helper", threadId: "chat-1", pinned: false)
        let pinnedBot = AgentItem(id: bot.id, name: bot.name, threadId: bot.threadId, pinned: true)
        let data = try JSONEncoder().encode(pinnedBot)
        store.connections["env-pc"]?.workspace = WorkspaceSnapshot(agents: [bot])
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://pc.invalid", authToken: nil,
            transport: MockTransport { request in
                #expect(request.httpMethod == "PATCH")
                #expect(request.url?.path == "/api/agents/helper")
                let body = try #require(request.httpBody)
                let payload = try JSONSerialization.jsonObject(with: body) as? [String: Any]
                #expect(payload?["pinned"] as? Bool == true)
                #expect(payload?.count == 1)
                return HTTPResponseData(statusCode: 200, data: data)
            })

        try await store.updateAgent(id: bot.id, pinned: true, environmentId: "env-pc")
        #expect(store.connections["env-pc"]?.workspace?.agents.first?.pinned == true)
        #expect(store.activeEnvironmentId == active)
    }
}
