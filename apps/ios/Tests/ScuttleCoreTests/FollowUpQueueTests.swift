import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct FollowUpQueueTests {
    @Test func failedDraftReturnsOnlyToItsOriginalEnvironmentAndThread() {
        let drafts = FailedDrafts()
        drafts.save("Create", environment: "one", thread: nil)
        drafts.save("Reply", environment: "one", thread: "a")

        #expect(drafts.take(environment: "two", thread: "a") == nil)
        #expect(drafts.take(environment: "one", thread: "b") == nil)
        #expect(drafts.take(environment: "one", thread: "a") == "Reply")
        #expect(drafts.take(environment: "one", thread: nil) == "Create")
        #expect(drafts.take(environment: "one", thread: nil) == nil)
    }

    @Test func failedThreadRequiresManualRetryForPlainFollowUp() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let queue = FollowUpQueue()
        let id = "thread-ada"
        var thread = try #require(store.threadDetails[id]?.detail?.thread)
        thread.status = .error(message: "Failed")
        store.applyEventToWorkspace(envId: "env-mini", event: .threadUpserted(thread))
        let settled = ThreadLive(threadId: id, activity: LiveActivity(kind: "settled", phrase: ""))
        store.applyEventToWorkspace(envId: "env-mini", event: .threadLive(settled))
        store.threadDetails[id]?.detail?.turns[0].approvals = []
        let message = FollowUpQueue.Message(
            environment: "env-mini", thread: id, text: "Next", prompt: "Next", selection: thread.modelSelection)
        queue.messages.append(message)

        #expect(queue.ready(in: store) == nil)
        queue.retry(message)
        #expect(queue.ready(in: store)?.id == message.id)
    }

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
