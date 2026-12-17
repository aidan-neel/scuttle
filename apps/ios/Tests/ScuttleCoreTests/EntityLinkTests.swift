import Foundation
import Testing
@testable import ScuttleCore

struct EntityLinkTests {
    let worker = EntityLink(kind: .thread, id: "worker")
    let issue = EntityLink(kind: .issue, id: "ticket")

    @Test func localAndQualifiedTargetsRoundTripAndRejectTraversal() {
        for kind in [EntityLink.Kind.thread, .issue] {
            for environment in [nil, "machine"] {
                let target = EntityLink(kind: kind, id: "abc-1", environmentId: environment)
                #expect(EntityLink(target.urlString) == target)
            }
        }
        #expect(EntityLink("scuttle-issue://env/%2e%2e") == nil)
        #expect(EntityLink("scuttle-thread://env%2Fother/thread") == nil)
        #expect(EntityLink("scuttle-issue://one/two/three") == nil)
        #expect(ThreadLinkTarget.parse("scuttle-issue://issue") == nil)
    }

    @Test func resolvesKnownKeysAndParenthesizedIssueLinksOnceInReadingOrder() {
        let message = "Astra finished in **SCUT-4** (tracked under [SCUT-1](scuttle-issue://ticket)). SCUT-4"
        let runs = MarkdownInline.parse(message, keys: ["SCUT-4": worker, "SCUT-1": issue])
        #expect(runs.compactMap(\.entity) == [worker, issue, worker])
        #expect(runs.contains(.link("SCUT-1", "scuttle-issue://ticket")))
        #expect(runs.last == .link("SCUT-4", "scuttle-thread://worker"))
    }

    @Test func cardsFollowVisibleMessageOrderAndSkipFencedAndDuplicateReferences() {
        let blocks: [MarkdownBlock] = [
            .code(id: 0, language: "", code: "SCUT-1"),
            .paragraph(id: 1, text: "[Worker](scuttle-thread://worker)"),
            .list(id: 2, items: ["SCUT-1", "SCUT-4"]),
            .quote(id: 3, text: "[Issue](scuttle-issue://ticket)")
        ]
        let links = MarkdownInline.references(in: blocks, keys: ["SCUT-4": worker, "SCUT-1": issue])
        #expect(links == [worker, issue])
    }

    @Test func skipsCodeLinksPathsAndUnknownOrJoinedKeys() {
        let message = """
        `SCUT-4` [SCUT-4](https://example.org/SCUT-4) https://example.org/?key=SCUT-4
        ./SCUT-4 SCUT-4.txt aSCUT-4 @SCUT-4 SCUT-4/name SCUT-404
        ```swift
        SCUT-4 [SCUT-1](scuttle-issue://ticket)
        ```
        SCUT-4.
        """
        let runs = MarkdownInline.parse(message, keys: ["SCUT-4": worker])
        #expect(runs.compactMap(\.entity) == [worker])
        #expect(runs.contains(.link("SCUT-4", "https://example.org/SCUT-4")))
    }

    @Test func userKeysAreClickableWithoutReformattingLiteralInput() {
        let text = "See SCUT-4 and [SCUT-1](scuttle-issue://ticket) **literal** `SCUT-4`"
        let runs = MarkdownInline.parse(text, keys: ["SCUT-4": worker], userMessage: true)
        #expect(runs.compactMap(\.entity) == [worker, issue])
        #expect(runs.last == .text(" **literal** `SCUT-4`"))
    }

    @Test func imagesKeepAltTextAndEncodedQueriesAndExcludeOtherAuthenticatedRoutes() {
        let message = """
        ![one](/api/attachments/a-1) ![two](/api/threads/t/local-image?path=x%20y.png)
        ![three](https://example.org/pic(1).png) ![bad](/api/settings)
        `![code](/api/attachments/a-2)`
        """
        let runs = MarkdownInline.parse(message)
        #expect(runs.contains(.image("one", .attachment("a-1"))))
        #expect(runs.contains(.image("two", .local("/api/threads/t/local-image?path=x%20y.png"))))
        #expect(runs.contains(.image("three", .remote("https://example.org/pic(1).png"))))
        #expect(runs.filter { if case .image = $0 { true } else { false } }.count == 3)
    }

    @Test func knownKeysStayInTheirProjectAndPreferIssuesOnCollision() {
        let agent = AgentItem(id: "agent", name: "Astra", projectId: "project")
        let item = AgentIssue(id: "ticket", agentId: agent.id, key: "SCUT-1", title: "Work", status: "todo")
        let thread = ThreadItem(
            id: "worker", projectId: "project", projectName: "Scuttle", title: "Prototype",
            modelSelection: ModelSelection(providerId: "p", providerKind: "test", model: "m"),
            createdAt: "", updatedAt: "")
        let links = ["SCUT-1", "SCUT-4"].map {
            WorkerLink(childThreadId: thread.id, key: $0, title: thread.title, status: "completed")
        }

        func keys(_ project: String) -> [String: EntityLink] {
            EntityLink.keys(projectId: project, agents: [agent], threads: [thread], issues: [item], workers: links)
        }

        #expect(keys("project") == ["SCUT-1": issue, "SCUT-4": worker])
        #expect(keys("other").isEmpty)
    }

    @Test func issueDecodesWorkspaceFields() throws {
        let data = Data("""
        {"id":"issue","agentId":"a","key":"SCUT-1","state":"in_progress","title":"Test",
         "priority":"urgent","description":"**Work**","assignedThreadId":"worker"}
        """.utf8)
        let value = try JSONDecoder().decode(AgentIssue.self, from: data)
        #expect(value.key == "SCUT-1")
        #expect(value.status == "in_progress")
        #expect(value.description == "**Work**")
        #expect(value.assignedThreadId == "worker")
    }
}
