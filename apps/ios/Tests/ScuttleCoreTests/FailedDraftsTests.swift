import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct FailedDraftsTests {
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
}
