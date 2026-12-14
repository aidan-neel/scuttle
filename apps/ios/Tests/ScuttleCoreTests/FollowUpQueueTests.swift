import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct FollowUpQueueTests {
    @Test func retryAfterErrorWaitsForActivityAndApprovalsToClear() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let queue = FollowUpQueue()
        let id = "thread-ada"
        var thread = try #require(store.threadDetails[id]?.detail?.thread)
        thread.status = .error(message: "Failed")
        store.applyEventToWorkspace(envId: "env-mini", event: .threadUpserted(thread))
        let message = FollowUpQueue.Message(
            environment: "env-mini", thread: id, text: "Retry", prompt: "Retry",
            selection: thread.modelSelection, error: FollowUpQueue.uncertainDelivery)
        queue.messages.append(message)
        queue.retry(message)
        #expect(queue.ready(in: store) == nil)

        let settled = ThreadLive(threadId: id, activity: LiveActivity(kind: "settled", phrase: ""))
        store.applyEventToWorkspace(envId: "env-mini", event: .threadLive(settled))
        #expect(queue.ready(in: store) == nil)

        store.threadDetails[id]?.detail?.turns[0].approvals = []
        #expect(queue.ready(in: store)?.id == message.id)
    }
}
