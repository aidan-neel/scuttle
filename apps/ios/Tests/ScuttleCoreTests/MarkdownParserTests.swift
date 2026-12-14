import Foundation
import Testing
@testable import ScuttleCore

struct MarkdownParserTests {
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
