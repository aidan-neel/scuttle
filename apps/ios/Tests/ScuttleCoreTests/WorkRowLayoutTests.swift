import Foundation
import ScuttleCore
import SwiftUI
import Testing
@testable import ScuttleUI

@MainActor
struct WorkRowLayoutTests {
    private let start = Date(timeIntervalSince1970: 1_797_156_000.875)

    @Test func unrevealedWorkAndEmptyBotReceiptsTakeNoSpace() {
        #expect(height(status: "running") == 0)
        #expect(height(status: "completed") == 0)
    }

    @Test func completedReceiptsLeaveNoGapInConversation() {
        #expect(height(status: "completed", thinking: "Checked the build") == 0)
        #expect(height(status: "completed", bot: false) == 0)
    }

    @Test func completedToolCallsStartCollapsedToOneReceipt() {
        let steps = (0..<3).map { index in
            ActivityItem(
                id: "tool-\(index)", turnId: "turn", threadId: "thread", kind: "tool",
                label: "Ran scuttle delegate task", activeLabel: "Delegating",
                status: "completed", startedAt: Formatting.iso8601String(from: start))
        }

        let receipt = height(status: "completed", thinking: "Checked the build", history: true)
        #expect(receipt > 0)
        #expect(height(status: "completed", activities: steps, history: true) == receipt)
    }

    private func height(
        status: String, thinking: String = "", bot: Bool = true, activities: [ActivityItem] = [], history: Bool = false
    ) -> CGFloat {
        let turn = ThreadTurn(
            id: "turn", threadId: "thread", userMessage: "Check", status: status,
            startedAt: Formatting.iso8601String(from: start),
            modelSelection: ModelSelection(providerId: "test", providerKind: "test", model: "test"),
            activities: activities)

        let row = VStack(spacing: 0) {
            WorkProgressView(
                turn: turn, thinkingText: thinking, running: status == "running",
                bot: bot, replied: false, history: history, now: { start })
            Color.clear.frame(width: 320, height: 1)
        }

        return (ImageRenderer(content: row).cgImage.map { CGFloat($0.height) } ?? 0) - 1
    }
}
