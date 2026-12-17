import Foundation
import SwiftUI
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct ChatInteractionTests {
    @Test func distanceToBottomCountsOnlyContentBelowTheVisibleRectangle() {
        var geometry = ScrollGeometry(
            contentOffset: CGPoint(x: 0, y: 1968),
            contentSize: CGSize(width: 402, height: 2394),
            contentInsets: EdgeInsets(top: 118, leading: 0, bottom: 34, trailing: 0),
            containerSize: CGSize(width: 402, height: 426))
        geometry.contentSize.height = geometry.visibleRect.maxY

        #expect(geometry.distanceToBottom == 0)
        geometry.contentOffset.y -= 80
        #expect(geometry.distanceToBottom == 80)
    }

    @Test func timestampStartsTheConversationAndReturnsAfterThirtyMinutes() throws {
        let start = "2026-12-15T00:15:00Z"
        let now = try #require(Formatting.parseISO8601(start))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(secondsFromGMT: 0))

        #expect(ChatTime.separator(previous: nil, current: start) == now)
        #expect(ChatTime.separator(previous: start, current: "2026-12-15T00:44:59Z") == nil)
        #expect(ChatTime.separator(previous: start, current: "2026-12-15T00:45:00Z") != nil)
        #expect(ChatTime.separator(previous: nil, current: "invalid") == nil)
        #expect(ChatTime.label(now, now: now, calendar: calendar) == "Today 12:15 AM")
        #expect(ChatTime.label(now, now: now.addingTimeInterval(86400), calendar: calendar) == "Yesterday 12:15 AM")
    }

    @Test func questionsUseTheirOwnOptionsAndEncodeAnswersByQuestionID() throws {
        let json = """
        {"id":"a","threadId":"t","turnId":"r","kind":"question","title":"Question","status":"pending",
         "createdAt":"2026-12-15T00:15:00Z","assistantMessageOffset":8,"options":[],"questions":[
           {"id":"q1","question":"Which one?","options":[{"id":"cancel","label":"Cancel the job"}]},
           {"id":"q2","question":"Platforms?","multiSelect":true,"options":[]}]}
        """
        let approval = try JSONDecoder().decode(PendingApproval.self, from: Data(json.utf8))
        #expect(approval.withStatus("resolved").assistantMessageOffset == 8)
        #expect(approval.prompts.first?.options.first?.id == "cancel")
        let payload = approval.submission(["q1": .single("cancel"), "q2": .multiple(["ios", "mac"])])
        let data = try JSONEncoder().encode(payload)
        let result = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let answers = result?["answers"] as? [String: Any]
        #expect(answers?["q1"] as? String == "cancel")
        #expect(answers?["q2"] as? [String] == ["ios", "mac"])
        #expect(result?["optionId"] == nil)
    }

    @Test func legacyQuestionsAndPermissionRequestsRemainDistinct() throws {
        let question = PendingApproval(
            id: "a", threadId: "t", turnId: "r", kind: "question", title: "Input",
            description: "Choose one", options: [ApprovalOption(id: "a", label: "First")], createdAt: "")
        #expect(question.prompts.first?.question == "Choose one")
        #expect(question.submission(["answer": .single("a")]).optionId == "a")
        #expect(question.submission(["answer": .single("Other")]).customText == "Other")
        let permission = PendingApproval(id: "b", threadId: "t", turnId: "r", title: "Run?", options: [], createdAt: "")
        #expect(permission.prompts.isEmpty)
        let dismissal = try JSONEncoder().encode(RespondApprovalPayload.dismiss)
        #expect(try JSONDecoder().decode([String: Bool].self, from: dismissal) == ["dismissed": true])
    }

    @Test func pooledProjectsRouteToTheirOwnerAndUnavailableTargetsCannotFallBack() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let pool = WorkspacePool(store)
        let selected = try #require(pool.projects.first { $0.project.id == "proj-forge" })
        #expect(pool.projects.count >= 2)
        #expect(pool.target(for: selected.id, model: nil)?.id == "env-pc")
        #expect(store.activeEnvironmentId == "env-mini")
        let scoped = WorkspacePool(store, environmentId: selected.id.environment)
        #expect(scoped.target(for: nil, model: nil)?.id == "env-pc")
        #expect(scoped.projects.map(\.id).contains(selected.id))
        #expect(scoped.projects.allSatisfy { $0.id.environment == "env-pc" })

        store.connections["env-pc"]?.workspace = nil
        #expect(WorkspacePool(store, environmentId: "env-pc").targets.isEmpty)
        #expect(WorkspacePool(store).target(for: selected.id, model: nil) == nil)
    }
}
