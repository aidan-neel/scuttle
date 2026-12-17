import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

struct MarkdownParserTests {
    @MainActor @Test func botPreviewKeepsWorkerNamesWithoutReadingLinkDestinationsOrLaterLines() {
        let summary = "\n**Done** by [PARC-2](scuttle-thread://worker-2)\n\nNext steps"
        #expect(InlineMarkdown.botPreview(summary, palette: .obsidian) == "Done by PARC-2")
    }

    @MainActor @Test func botPreviewBoundsLongSingleLineReplies() {
        let long = String(repeating: "👩🏽‍💻", count: 110)
        #expect(InlineMarkdown.botPreview(long, palette: .obsidian) == String(long.prefix(96)) + "…")
        #expect(InlineMarkdown.botPreview("Ready", palette: .obsidian) == "Ready")
    }

    @MainActor @Test func nestedIssueLinksKeepVisibleLabelsAndClickableDestinations() {
        let source = "Astra **[SCUT-4](scuttle-thread://worker)** (tracked under [SCUT-1](scuttle-issue://ticket))"
        let text = InlineMarkdown.attributed(source, palette: .obsidian, size: 15)
        #expect(String(text.characters) == "Astra SCUT-4 (tracked under SCUT-1)")
        #expect(text.runs.compactMap { $0.link?.absoluteString } == ["scuttle-thread://worker", "scuttle-issue://ticket"])
    }

    @MainActor @Test func workerLinksKeepTheirLabelAndDestinationOutsideCode() {
        let reference = "[PARC-2](scuttle-thread://worker-2)"
        let link = InlineMarkdown.attributed(reference, palette: .obsidian, size: 15)
        #expect(String(link.characters) == "PARC-2")
        #expect(link.link?.absoluteString == "scuttle-thread://worker-2")

        let literal = InlineMarkdown.attributed("`\(reference)`", palette: .obsidian, size: 15)
        #expect(String(literal.characters).contains(reference))
        #expect(literal.link == nil)
    }

    @Test("Incremental streaming MarkdownParser matches cold parse across all edge cases")
    func incrementalMarkdownEquivalence() {
        let chunks: [String] = [
            "Intro line 1\r\n",
            "Intro line 2\n\n",
            "#",
            "# Heading 1\n",
            "-",
            " first item\n",
            "- second item\n",
            "Paragraph right after list\n",
            "> quote one\n",
            "> quote two\n",
            "```",
            "swift\nlet a = 1\r\nlet b = 2\n",
            "``",
            "`\n",
            "1. ordered one\n2) ordered two\n\nTail prose without newline",
        ]

        var incrementalHistory: [[MarkdownBlock]] = []
        MarkdownParser.clearCache()
        var acc = ""
        for chunk in chunks {
            acc.append(chunk)
            incrementalHistory.append(MarkdownParser.parse(acc))
        }

        acc = ""
        for (idx, chunk) in chunks.enumerated() {
            acc.append(chunk)
            MarkdownParser.clearCache()
            let cold = MarkdownParser.parse(acc)
            #expect(incrementalHistory[idx] == cold, "Mismatch at chunk \(idx)")
        }
    }

    @Test func replacingListWithParagraphContinuationReparsesBothLines() {
        MarkdownParser.clearCache()
        _ = MarkdownParser.parse("Hello\n- item")
        let incremental = MarkdownParser.parse("Hello\nworld")
        MarkdownParser.clearCache()
        #expect(incremental == MarkdownParser.parse("Hello\nworld"))
    }
}
