import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct FailedDraftsTests {
    @Test func failedDraftReturnsOnlyToItsOriginalEnvironmentAndThread() {
        let drafts = FailedDrafts()
        drafts.save("Create", environment: "one", thread: nil)
        let photo = PhotoUpload(data: Data([1]), format: .jpeg)
        drafts.save("Reply", environment: "one", thread: "a", uploads: [photo])

        #expect(drafts.take(environment: "two", thread: "a") == nil)
        #expect(drafts.take(environment: "one", thread: "b") == nil)
        let reply = drafts.take(environment: "one", thread: "a")
        #expect(reply?.text == "Reply")
        #expect(reply?.uploads == [photo])
        #expect(drafts.take(environment: "one", thread: nil)?.text == "Create")
        #expect(drafts.take(environment: "one", thread: nil) == nil)
    }
}
