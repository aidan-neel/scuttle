import ScuttleCore
import SwiftUI

/// Assistant markdown rendered either as borderless thread prose or stacked Scuttle bot bubbles
/// matching `apps/web/src/components/thread/messages.css` and `markdownMessages.ts`.
struct MarkdownView: View {
    let text: String
    var bubbles: Bool = false
    var followedByTyping: Bool = false

    @Environment(\.palette) private var palette

    var body: some View {
        let parsed = MarkdownParser.parse(text)
        if bubbles {
            let groups = MessageBlockGrouper.group(parsed)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(groups.enumerated()), id: \.element.id) { index, group in
                    let prevIsBubble = index > 0 && groups[index - 1].isBubble
                    let nextIsBubble = (index + 1 < groups.count && groups[index + 1].isBubble)
                        || (index == groups.count - 1 && followedByTyping)

                    switch group {
                    case .bubble(_, let blocks):
                        botBubble(blocks: blocks, mergesTop: prevIsBubble, mergesBottom: nextIsBubble)
                            .padding(.top, index == 0 ? 0 : (prevIsBubble ? 4 : 10))
                    case .block(_, let block):
                        blockView(block, inBubble: false)
                            .padding(.top, index == 0 ? 0 : 10)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(parsed) { block in
                    blockView(block, inBubble: false)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func botBubble(blocks: [MarkdownBlock], mergesTop: Bool, mergesBottom: Bool) -> some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: mergesTop ? 5 : 14,
            bottomLeadingRadius: mergesBottom ? 5 : 14,
            bottomTrailingRadius: 14,
            topTrailingRadius: 14,
            style: .continuous
        )

        return HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(blocks) { block in
                    blockView(block, inBubble: true)
                }
            }
            .padding(.horizontal, 13)
            .padding(.vertical, 8.5)
            .background(palette.bubble, in: shape)
            .overlay { shape.strokeBorder(palette.hairline, lineWidth: 0.5) }

            Spacer(minLength: 24)
        }
    }

    @ViewBuilder
    private func blockView(_ block: MarkdownBlock, inBubble: Bool) -> some View {
        switch block {
        case .paragraph(_, let text):
            prose(text, size: inBubble ? 14.5 : 15, expandWidth: !inBubble)
        case .heading(_, let level, let text):
            Text(InlineMarkdown.attributed(text, palette: palette, size: level <= 1 ? 17 : 15.5))
                .font(.system(size: level <= 1 ? 17 : 15.5, weight: .semibold))
                .foregroundStyle(palette.fg)
                .padding(.top, inBubble ? 0 : 4)
                .fixedSize(horizontal: false, vertical: true)
        case .code(_, let language, let code):
            CodeBlockView(language: language, code: code)
        case .list(_, let items):
            VStack(alignment: .leading, spacing: inBubble ? 5 : 7) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("•")
                            .font(.system(size: 14.5, weight: .bold))
                            .foregroundStyle(palette.fgFaint)
                        prose(item, size: inBubble ? 14.5 : 15, expandWidth: !inBubble)
                    }
                }
            }
        case .quote(_, let text):
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 1)
                    .fill(palette.edgeStrong)
                    .frame(width: 2)
                prose(text, size: 14, expandWidth: !inBubble)
                    .foregroundStyle(palette.fgMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func prose(_ text: String, size: CGFloat, expandWidth: Bool) -> some View {
        Text(InlineMarkdown.attributed(text, palette: palette, size: size))
            .font(.system(size: size))
            .foregroundStyle(palette.fg)
            .lineSpacing(3)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: expandWidth ? .infinity : nil, alignment: .leading)
    }
}

private enum MessageBlockGroup: Identifiable {
    case bubble(id: Int, blocks: [MarkdownBlock])
    case block(id: Int, block: MarkdownBlock)

    var id: Int {
        switch self {
        case .bubble(let id, _): id
        case .block(let id, _): id
        }
    }

    var isBubble: Bool {
        if case .bubble = self { return true }
        return false
    }
}

private enum MessageBlockGrouper {
    static func group(_ blocks: [MarkdownBlock]) -> [MessageBlockGroup] {
        var groups: [MessageBlockGroup] = []
        var prevWasHeading = false

        for block in blocks {
            let isCode: Bool
            let isListOrQuote: Bool
            let isHeading: Bool
            switch block {
            case .code:
                isCode = true
                isListOrQuote = false
                isHeading = false
            case .list, .quote:
                isCode = false
                isListOrQuote = true
                isHeading = false
            case .heading:
                isCode = false
                isListOrQuote = false
                isHeading = true
            case .paragraph:
                isCode = false
                isListOrQuote = false
                isHeading = false
            }

            let continues = isListOrQuote || prevWasHeading
            prevWasHeading = isHeading

            if isCode {
                groups.append(.block(id: block.id, block: block))
            } else if continues, case .bubble(let id, var existing) = groups.last {
                existing.append(block)
                groups[groups.count - 1] = .bubble(id: id, blocks: existing)
            } else {
                groups.append(.bubble(id: block.id, blocks: [block]))
            }
        }
        return groups
    }
}

/// Inline `code`, **bold**, and worker tags such as **RELA-1**, which take the accent colour
/// the way the desktop transcript shows them.
enum InlineMarkdown {
    private static let codePad = "\u{202F}"

    static func attributed(_ source: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var result = AttributedString()
        var plain = ""
        var cursor = source.startIndex

        func flushPlain() {
            guard !plain.isEmpty else { return }
            result.append(AttributedString(plain))
            plain = ""
        }

        while cursor < source.endIndex {
            let rest = source[cursor...]
            if rest.hasPrefix("`"), let close = source[source.index(after: cursor)...].firstIndex(of: "`") {
                flushPlain()
                result.append(codeRun(String(source[source.index(after: cursor)..<close]), palette: palette, size: size))
                cursor = source.index(after: close)
            } else if rest.hasPrefix("**"), let close = source[source.index(cursor, offsetBy: 2)...].range(of: "**") {
                flushPlain()
                result.append(boldRun(String(source[source.index(cursor, offsetBy: 2)..<close.lowerBound]), palette: palette, size: size))
                cursor = close.upperBound
            } else {
                plain.append(source[cursor])
                cursor = source.index(after: cursor)
            }
        }
        flushPlain()

        return result
    }

    private static func codeRun(_ code: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var run = AttributedString(codePad + code + codePad)
        let font: Font = .system(size: size * 0.86, weight: .medium, design: .monospaced)
        let ink: Color = palette.fg
        let fill: Color = palette.codePill
        run.font = font
        run.foregroundColor = ink
        run.backgroundColor = fill
        return run
    }

    private static func boldRun(_ text: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var run = AttributedString(text)
        let font: Font = .system(size: size, weight: .semibold)
        run.font = font
        if isWorkerTag(text) {
            let ink: Color = palette.accent
            run.foregroundColor = ink
        }
        return run
    }

    private static func isWorkerTag(_ text: String) -> Bool {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2, parts[0].count >= 2, !parts[1].isEmpty else { return false }
        return parts[0].allSatisfy { $0.isASCII && $0.isUppercase } && parts[1].allSatisfy { $0.isASCII && $0.isNumber }
    }
}

struct CodeBlockView: View {
    let language: String
    let code: String

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @State private var didCopy = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)

        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "code" : language)
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .foregroundStyle(palette.fgFaint)
                Spacer()
                copyButton
            }
            .padding(.leading, 12)
            .padding(.trailing, 6)
            .frame(height: 30)

            Hairline()

            codeText
        }
        .background(palette.recessed, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    @ViewBuilder
    private var codeText: some View {
        let text = Text(code)
            .font(.system(size: 12.5, design: .monospaced))
            .foregroundStyle(palette.fg)
            .lineSpacing(3)
            .padding(12)
            .textSelection(.enabled)

        if isSnapshotRendering {
            text
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            ScrollView(.horizontal) {
                text.fixedSize()
            }
            .scrollIndicators(.hidden)
        }
    }

    private var copyButton: some View {
        Button {
            Clipboard.copy(code)
            didCopy = true
            Task { await resetCopied() }
        } label: {
            Label(didCopy ? "Copied" : "Copy", systemImage: didCopy ? "checkmark" : "doc.on.doc")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(didCopy ? palette.success : palette.fgMuted)
                .padding(.horizontal, 8)
                .frame(height: 24)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
    }

    private func resetCopied() async {
        do {
            try await Task.sleep(for: .seconds(1.6))
        } catch {
            return
        }
        withAnimation(.easeOut(duration: 0.2)) { didCopy = false }
    }
}
