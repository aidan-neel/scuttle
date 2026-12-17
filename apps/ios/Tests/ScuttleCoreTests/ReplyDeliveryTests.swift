import Foundation
import Testing
@testable import ScuttleUI

@MainActor
struct ReplyDeliveryTests {
    @Test func streamsOnlyCompleteMessagesAndPacesTheFinalBurst() {
        let now = Date()
        var delivery = ReplyDelivery(ReplyInput(text: "First", status: "running"), now: now)
        #expect(delivery.visible.isEmpty && delivery.typing)
        delivery.update(ReplyInput(text: "First\r\n\r\nSec", status: "running"), now: now)
        #expect(delivery.visible.map(\.source) == ["First"])
        let end = ReplyInput(text: "First\n\nSecond\n\nThird", status: "completed")
        delivery.update(end, now: now.addingTimeInterval(0.3))
        #expect(delivery.visible.count == 1 && delivery.typing)
        delivery.update(end, now: now.addingTimeInterval(0.36))
        #expect(delivery.visible.count == 2 && delivery.typing)
        delivery.update(end, now: now.addingTimeInterval(0.72))
        #expect(delivery.visible.count == 3 && !delivery.typing)
        #expect(ReplyDelivery(end).visible.count == 3)
    }

    @Test func groupsMarkdownAndDoesNotSplitInsideOpenFences() {
        let text = "## Header\n\n**Intro**\n\n- one\n- two\n\n" + "\u{60}\u{60}\u{60}swift\nprint(1)\n\nprint(2)"
        let input = ReplyInput(text: text, status: "running")
        let delivery = ReplyDelivery(input)
        #expect(delivery.visible.count == 1)
        #expect(delivery.visible.first?.blocks.count == 3)
        #expect(delivery.visible.first?.source == "## Header\n\n**Intro**\n\n- one\n- two")
        #expect(ReplyDelivery(ReplyInput(text: text, status: "completed")).visible.count == 2)
    }

    @Test func flushesAtApprovalsAndDoesNotAnimateHistoryOrReducedMotion() {
        let text = "First\n\nSecond"
        var delivery = ReplyDelivery(ReplyInput(text: text, status: "running"))
        delivery.update(ReplyInput(text: text, status: "running", boundary: .approval("approval")))
        #expect(delivery.visible.count == 2 && !delivery.typing)
        delivery.update(ReplyInput(text: text, status: "running"))
        #expect(delivery.visible.count == 2)
        delivery.update(ReplyInput(text: text + "\n\nThird", status: "completed", reduced: true))
        #expect(delivery.visible.count == 3 && delivery.deadline == nil)
    }

    @Test func aDelayedTickUsesTheLatestResponseAndStopsOnInterrupt() {
        let start = Date()
        var delivery = ReplyDelivery(ReplyInput(text: "", status: "running"), now: start)
        let first = String(repeating: "a", count: 220)
        delivery.update(ReplyInput(text: first + "\n\nB\n\n", status: "running"), now: start)
        #expect(delivery.deadline == start.addingTimeInterval(0.9))

        delivery.update(ReplyInput(text: first + "\n\nB\n\nC", status: "completed"), now: start)
        delivery.tick(at: start.addingTimeInterval(0.91))
        #expect(delivery.visible.map(\.source) == [first, "B"])
        #expect(delivery.typing)
        delivery.tick(at: start.addingTimeInterval(1.3))
        #expect(delivery.visible.last?.source == "C" && !delivery.typing)

        delivery.update(ReplyInput(text: "Replaced", status: "interrupted"))
        #expect(delivery.visible.map(\.source) == ["Replaced"])
        #expect(!delivery.typing && delivery.deadline == nil)
    }

    @Test func toolBoundaryFlushesOnceAndRetainsTheBubbleWhenStreamingResumes() {
        var delivery = ReplyDelivery(ReplyInput(text: "Before", status: "running"))
        delivery.update(ReplyInput(text: "Before", status: "running", boundary: .tool("step")))
        #expect(delivery.visible.first?.source == "Before" && !delivery.typing)
        delivery.update(ReplyInput(text: "Before more", status: "running", boundary: .tool("step")))
        #expect(delivery.visible.first?.source == "Before" && !delivery.typing)
        delivery.update(ReplyInput(text: "Before more", status: "running"))
        #expect(delivery.visible.first?.source == "Before" && delivery.typing)
    }

    @Test func consecutiveToolsAndApprovalsStayQuietWithoutNewText() {
        var delivery = ReplyDelivery(ReplyInput(text: "", status: "running"))
        #expect(!delivery.typing)
        for tool in ["run", "check"] {
            delivery.update(ReplyInput(text: "", status: "running", boundary: .tool(tool)))
            #expect(!delivery.typing)
            delivery.update(ReplyInput(text: "", status: "running"))
            #expect(!delivery.typing)
        }

        delivery.update(ReplyInput(text: "", status: "running", boundary: .approval("approval")))
        #expect(!delivery.typing)
        delivery.update(ReplyInput(text: "", status: "running"))
        #expect(!delivery.typing)
        delivery.update(ReplyInput(text: "Done", status: "completed"))
        #expect(!delivery.typing && delivery.visible.last?.source == "Done")
    }

    @Test func typingStopsWhenTheQueueDrainsUnlessMoreTextIsStreaming() {
        let now = Date()
        let text = "First\r\n\r\nSecond\r\n\r\n"
        for tail in [" ", "Next"] {
            var delivery = ReplyDelivery(ReplyInput(text: text + tail, status: "running"), now: now)
            #expect(delivery.visible.count == 1 && delivery.typing)
            delivery.tick(at: now.addingTimeInterval(1))
            #expect(delivery.visible.count == 2 && delivery.deadline == nil)
            #expect(delivery.typing == (tail == "Next"))
        }
    }

    @Test func copyIncludesFinalLineAndMultibyteTextWithoutATrailingNewline() {
        let text = "First\n\nA longer line\nEnds here 🌱"
        let messages = ReplyMessage.parse(text, complete: true)
        #expect(messages.map(\.source) == ["First", "A longer line\nEnds here 🌱"])
    }

    @Test func workClockMatchesDesktop() {
        #expect(WorkProgressView.formatElapsed(750) == "0s")
        #expect(WorkProgressView.formatElapsed(61_600) == "1m 01s")
        #expect(WorkProgressView.formatElapsed(3_600_000) == "1h 00m")
    }
}
