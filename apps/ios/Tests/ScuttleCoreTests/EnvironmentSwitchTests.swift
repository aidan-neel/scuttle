import Foundation
import Testing
@testable import ScuttleCore

@MainActor
struct EnvironmentSwitchTests {
    @Test func workerIdentitySurvivesStatusAndUnreadUpdates() throws {
        func decode(_ fields: String) throws -> ThreadItem {
            let json = """
            {
              \(fields)
              "id":"child", "projectId":"p", "projectName":"Tools",
              "title":"PARC-2", "runtime":"local", "branch":"main", "cwd":"/tmp",
              "modelSelection":{"providerId":"claude","providerKind":"claude","model":"test"},
              "runtimeMode":"auto", "interactionMode":"default", "status":{"kind":"idle"},
              "createdAt":"2026-12-14", "updatedAt":"2026-12-14"
            }
            """
            return try JSONDecoder().decode(ThreadItem.self, from: Data(json.utf8))
        }

        let legacy = try decode("")
        let task = #""worker":{"parentThreadId":"lead","title":"Check ratios"},"#
        let unread = try decode(task + #""unreadAt":"2026-12-14","#)
        var worker = try decode(task)
        #expect(worker.worker?.title == "Check ratios")
        #expect(!legacy.isWorker)
        #expect(unread.isWorker)
        #expect(worker.isWorker)

        worker.status = .needsInput(approvalId: "request")
        #expect(worker.isWorker)
        worker.status = .running(startedAt: "2026-12-14", phase: "working")
        #expect(worker.isWorker)
        worker.status = .error(message: "Stopped")
        #expect(worker.isWorker)
    }

    @Test(arguments: [true, false])
    func creatingBotWithoutProjectRequestsScratchOnTarget(cached: Bool) async throws {
        let store = PreviewFixtures.makePopulatedStore()
        if !cached { store.connections["env-pc"]?.workspace = nil }
        let failure = APIError(statusCode: 503, message: "Unavailable")
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { request in
                #expect(request.url?.path == "/api/projects/scratch")
                throw failure
            })

        await #expect(throws: APIError.self) {
            _ = try await store.createAgent(name: "Build", environmentId: "env-pc")
        }
    }

    private struct MoveResponse: Encodable {
        let kind = "moved"
        var agent: AgentItem? = nil
        let thread: ThreadItem
        let handoff: EnvironmentHandoff
    }

    @Test(arguments: [true, false])
    func movingOnAnotherHostUpdatesOnlyItsBotAndThread(queued: Bool) async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let before = try #require(store.threadDetails["thread-ada"]?.detail)
        let thread = before.thread
        let bot = AgentItem(id: "bot", name: "Helper", threadId: thread.id)
        store.connections["env-pc"]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [bot])

        let destination = EnvironmentBinding(id: "env-mini", name: "Mini")
        let moved = ThreadItem(
            id: thread.id, projectId: thread.projectId, projectName: thread.projectName, title: thread.title,
            modelSelection: thread.modelSelection, environment: destination,
            createdAt: thread.createdAt, updatedAt: thread.updatedAt)
        let updated = AgentItem(id: bot.id, name: "Updated", threadId: thread.id, environment: destination)
        let handoff = EnvironmentHandoff(
            id: "handoff", threadId: thread.id, to: destination, fromCwd: "/from", toCwd: "/to",
            summary: "Moved", createdAt: moved.updatedAt)
        let data = try JSONEncoder().encode(MoveResponse(agent: queued ? nil : updated, thread: moved, handoff: handoff))
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://pc.invalid", authToken: nil,
            transport: MockTransport { request in
                let path = queued ? "/api/threads/thread-ada/environment-move" : "/api/agents/bot/handoff-environment"
                #expect(request.url?.path == path)
                return HTTPResponseData(statusCode: 200, data: data)
            })

        if queued {
            _ = try await store.queueConversationMove(
                threadId: thread.id, targetEnvironmentId: destination.id, hostEnvironmentId: "env-pc")
        } else {
            _ = try await store.moveConversation(
                threadId: thread.id, agentId: bot.id, targetEnvironmentId: destination.id, hostEnvironmentId: "env-pc")
        }

        let workspace = try #require(store.connections["env-pc"]?.workspace)
        #expect(workspace.threads == [moved])
        #expect(workspace.agents.first?.environment == destination)
        #expect(workspace.agents.first?.name == (queued ? bot.name : updated.name))
        #expect(store.threadDetails[thread.id]?.detail == before)
        #expect(store.activeWorkspace.threads.contains(thread))

        store.applyEventToWorkspace(envId: "env-pc", event: .threadUpserted(thread))
        #expect(store.connections["env-pc"]?.workspace?.agents.first?.environment == nil)
    }

    @Test(arguments: ["send", "move", "queueMove"])
    func lateResponseLeavesNewEnvironmentUntouched(operation: String) async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let before = try #require(store.threadDetails[id]?.detail)
        var moved = before.thread
        moved.status = .error(message: "Original environment")
        let handoff = EnvironmentHandoff(
            id: "handoff", threadId: id, fromCwd: "/from", toCwd: "/to",
            summary: "Moved", createdAt: moved.updatedAt)
        let turn = ThreadTurn(
            id: "late", threadId: id, userMessage: "Continue", status: "running",
            startedAt: moved.updatedAt, modelSelection: moved.modelSelection)
        let data = try operation == "send"
            ? JSONEncoder().encode(turn)
            : JSONEncoder().encode(MoveResponse(thread: moved, handoff: handoff))
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { _ in
                await MainActor.run {
                    store.activeEnvironmentId = "env-pc"
                    store.threadDetails[id]?.detail = before
                }
                return HTTPResponseData(statusCode: 200, data: data)
            })

        switch operation {
        case "send":
            try await store.sendTurn(threadId: id, prompt: "Continue")
        case "move":
            _ = try await store.moveConversation(threadId: id, agentId: nil, targetEnvironmentId: nil)
        default:
            _ = try await store.queueConversationMove(threadId: id, targetEnvironmentId: nil)
        }

        #expect(store.threadDetails[id]?.detail == before)
        #expect(store.activeWorkspace.threads.first { $0.id == id } == before.thread)
        if operation != "send" {
            let original = store.connections["env-mini"]?.workspace
            #expect(original?.threads.first { $0.id == id } == moved)
        }
    }
}
