import Foundation
import Testing
@testable import ScuttleCore

@MainActor
struct RemoteQueueTests {
    @Test func queueFollowsOnlyTheSelectedEnvironment() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let data = Data(#"{"kind":"queue.updated","threadId":"thread-ada","queuedTurns":[{"id":"q","threadId":"thread-ada","prompt":"Review","position":1,"status":"queued"}]}"#.utf8)
        let event = PushEventDecoder.decode(data)
        await store.handleServerEvent(environmentId: "other", event: event)
        #expect(store.threadDetails[id]?.detail?.queuedTurns == nil)

        await store.handleServerEvent(environmentId: "env-mini", event: event)
        let item = try #require(store.threadDetails[id]?.detail?.queuedTurns?.first)
        #expect(item.prompt == "Review")
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { request in
                #expect(request.httpMethod == "DELETE")
                #expect(request.url?.path == "/api/threads/thread-ada/queue/q")
                return HTTPResponseData(statusCode: 204, data: Data())
            })
        try await store.cancelQueuedTurn(item)
        #expect(store.threadDetails[id]?.detail?.queuedTurns == [])
    }

    @Test func queuePushDuringRefreshWinsOverOldSnapshot() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let id = "thread-ada"
        let detail = try #require(store.threadDetails[id]?.detail)
        let data = try JSONEncoder().encode(detail)
        let item = QueuedTurn(id: "q", threadId: id, prompt: "Review", status: "queued", position: 1)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { request in
                if request.httpMethod == "POST" {
                    let body = try #require(request.httpBody)
                    let payload = try JSONDecoder().decode([String: String].self, from: body)
                    #expect(payload == ["prompt": "Review", "mode": "queue"])
                    return HTTPResponseData(statusCode: 201, data: Data(#"{"kind":"queued"}"#.utf8))
                }

                await store.handleServerEvent(
                    environmentId: "env-mini", event: .queueUpdated(threadId: id, turns: [item]))
                return HTTPResponseData(statusCode: 200, data: data)
            })

        try await store.sendTurn(threadId: id, prompt: "Review", mode: "queue")
        #expect(store.threadDetails[id]?.detail?.queuedTurns == [item])
        let afterSend = store.threadDetails[id]?.detail?.turns
        #expect(afterSend?.contains { $0.approvals.contains(where: \.isPending) } == false)

        await store.handleServerEvent(environmentId: "env-mini", event: .queueUpdated(threadId: id, turns: []))
        #expect(store.threadDetails[id]?.detail?.queuedTurns == [])
        #expect(store.threadDetails[id]?.detail?.turns == afterSend)
    }

    @Test func decodesEnvironmentQueueEvents() {
        let data = Data(#"{"kind":"queue.updated","threadId":"thread-ada","queuedTurns":[]}"#.utf8)
        #expect(PushEventDecoder.decode(data) != .ignored)
    }
}
