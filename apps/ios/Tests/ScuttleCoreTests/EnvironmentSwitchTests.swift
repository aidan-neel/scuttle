import Foundation
import Testing
@testable import ScuttleCore

@MainActor
struct EnvironmentSwitchTests {
    @Test func workerHistoryOnlyGroupsIdleWorkersWithoutUnreadUpdates() throws {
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
        #expect(!legacy.isIdleWorker)
        #expect(!unread.isIdleWorker)
        #expect(worker.isIdleWorker)

        worker.status = .needsInput(approvalId: "request")
        #expect(!worker.isIdleWorker)
        worker.status = .running(startedAt: "2026-12-14", phase: "working")
        #expect(!worker.isIdleWorker)
        worker.status = .error(message: "Stopped")
        #expect(!worker.isIdleWorker)
    }

    @Test func creatingBotOnUncachedMachineDoesNotBorrowActiveProject() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        store.connections["env-pc"]?.workspace = nil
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
        let thread: ThreadItem
        let handoff: EnvironmentHandoff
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
