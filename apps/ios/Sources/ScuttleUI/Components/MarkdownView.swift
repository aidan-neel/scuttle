import ScuttleCore
import SwiftUI

/// Assistant markdown rendered either as borderless thread prose or stacked Scuttle bot bubbles
/// matching `apps/web/src/components/thread/messages.css` and `markdownMessages.ts`.
struct MarkdownView: View, Equatable {
    let text: String
    var bubbles: Bool = false

    @Environment(\.palette) private var palette

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.text == rhs.text
            && lhs.bubbles == rhs.bubbles
    }

    var body: some View {
        let parsed = MarkdownParser.parse(text)
        if bubbles {
            let groups = MessageBlockGrouper.group(parsed)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(groups.enumerated()), id: \.element.id) { index, group in
                    let prevIsBubble = index > 0 && groups[index - 1].isBubble
                    let nextIsBubble = index + 1 < groups.count && groups[index + 1].isBubble

                    switch group {
                    case .bubble(_, let blocks):
                        MarkdownBubbleView(
                            blocks: blocks,
                            mergesTop: prevIsBubble,
                            mergesBottom: nextIsBubble,
                            palette: palette
                        )
                        .equatable()
                        .padding(.top, index == 0 ? 0 : (prevIsBubble ? 4 : 10))
                    case .block(_, let block):
                        MarkdownBlockView(block: block, inBubble: false, palette: palette)
                            .equatable()
                            .padding(.top, index == 0 ? 0 : 10)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(parsed) { block in
                    MarkdownBlockView(block: block, inBubble: false, palette: palette)
                        .equatable()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct MarkdownBubbleView: View, Equatable {
    let blocks: [MarkdownBlock]
    let mergesTop: Bool
    let mergesBottom: Bool
    let palette: ScuttlePalette

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.blocks == rhs.blocks
            && lhs.mergesTop == rhs.mergesTop
            && lhs.mergesBottom == rhs.mergesBottom
            && lhs.palette == rhs.palette
    }

    var body: some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: mergesTop ? 6 : 20,
            bottomLeadingRadius: mergesBottom ? 6 : 20,
            bottomTrailingRadius: 20,
            topTrailingRadius: 20,
            style: .continuous
        )

        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(blocks) { block in
                    MarkdownBlockView(block: block, inBubble: true, palette: palette)
                        .equatable()
                }
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 10)
            .background(palette.bubble, in: shape)

            Spacer(minLength: 24)
        }
    }
}

private struct MarkdownBlockView: View, Equatable {
    let block: MarkdownBlock
    let inBubble: Bool
    let palette: ScuttlePalette

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.block == rhs.block
            && lhs.inBubble == rhs.inBubble
            && lhs.palette == rhs.palette
    }

    var body: some View {
        switch block {
        case .paragraph(_, let text):
            prose(text, size: inBubble ? 16 : 17, expandWidth: !inBubble)
        case .heading(_, let level, let text):
            Text(InlineMarkdown.attributed(text, palette: palette, size: level <= 1 ? 20 : 18))
                .font(.system(size: level <= 1 ? 20 : 18, weight: .semibold))
                .foregroundStyle(palette.fg)
                .padding(.top, inBubble ? 0 : 4)
                .fixedSize(horizontal: false, vertical: true)
        case .code(_, let language, let code):
            CodeBlockView(language: language, code: code)
        case .list(_, let items):
            VStack(alignment: .leading, spacing: inBubble ? 5 : 8) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("•")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(palette.fgSubtle)
                        prose(item, size: inBubble ? 16 : 17, expandWidth: !inBubble)
                    }
                }
            }
        case .quote(_, let text):
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 1)
                    .fill(palette.edgeStrong)
                    .frame(width: 2)
                prose(text, size: 16, expandWidth: !inBubble)
                    .foregroundStyle(palette.fgMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func prose(_ text: String, size: CGFloat, expandWidth: Bool) -> some View {
        Text(InlineMarkdown.attributed(text, palette: palette, size: size))
            .font(.system(size: size))
            .foregroundStyle(palette.fg)
            .lineSpacing(size >= 17 ? 5 : 4)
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
        groups.reserveCapacity(blocks.count)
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
@MainActor
enum InlineMarkdown {
    private static let maxCacheEntries = 512

    private struct CacheKey: Hashable {
        let source: String
        let sizeBits: UInt64
        let isDark: Bool
        let fg: Color
        let accentText: Color
    }

    private static var cache: [CacheKey: AttributedString] = [:]
    private static var order: [CacheKey] = []

    static func clearCache() {
        cache.removeAll(keepingCapacity: true)
        order.removeAll(keepingCapacity: true)
    }

    static func botPreview(_ summary: String, palette: ScuttlePalette) -> String {
        let line = summary.drop(while: \.isWhitespace).prefix { !$0.isNewline }
        let text = attributed(String(line), palette: palette, size: 14).characters
        let limit = 96

        guard text.count > limit else { return String(text) }
        return String(text.prefix(limit)) + "…"
    }

    static func attributed(_ source: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        guard !source.isEmpty else { return AttributedString() }

        let key = CacheKey(
            source: source,
            sizeBits: Double(size).bitPattern,
            isDark: palette.isDark,
            fg: palette.fg,
            accentText: palette.accentText
        )
        if let hit = cache[key] {
            return hit
        }

        let built = buildAttributed(source, palette: palette, size: size)
        if order.count >= maxCacheEntries {
            let evictCount = maxCacheEntries / 4
            for i in 0..<evictCount {
                cache.removeValue(forKey: order[i])
            }
            order.removeFirst(evictCount)
        }
        cache[key] = built
        order.append(key)
        return built
    }

    private static func buildAttributed(_ source: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var hasMarkup = false
        for byte in source.utf8 {
            if byte == 0x60 || byte == 0x2A || byte == 0x5B {
                hasMarkup = true
                break
            }
        }
        if !hasMarkup {
            return AttributedString(source)
        }

        var result = AttributedString()
        var plainStart = source.startIndex
        var cursor = source.startIndex

        func flushPlain(upTo end: String.Index) {
            guard plainStart < end else { return }
            result.append(AttributedString(source[plainStart..<end]))
        }

        while cursor < source.endIndex {
            let ch = source[cursor]
            if ch == "`" {
                let afterOpen = source.index(after: cursor)
                if let close = source[afterOpen...].firstIndex(of: "`") {
                    flushPlain(upTo: cursor)
                    result.append(codeRun(String(source[afterOpen..<close]), palette: palette, size: size))
                    cursor = source.index(after: close)
                    plainStart = cursor
                    continue
                }
            } else if ch == "[",
                      let match = source[cursor...].prefixMatch(of: #/\[([^\]\n]{1,128})\]\((scuttle-thread://[A-Za-z0-9_-]{1,128})\)/#),
                      let url = URL(string: String(match.2)) {
                flushPlain(upTo: cursor)
                var link = AttributedString(String(match.1))
                link.link = url
                link.foregroundColor = palette.accentText
                result.append(link)
                cursor = match.range.upperBound
                plainStart = cursor
                continue
            } else if ch == "*" {
                let second = source.index(after: cursor)
                if second < source.endIndex && source[second] == "*" {
                    let afterOpen = source.index(after: second)
                    if let close = source[afterOpen...].range(of: "**") {
                        flushPlain(upTo: cursor)
                        result.append(boldRun(String(source[afterOpen..<close.lowerBound]), palette: palette, size: size))
                        cursor = close.upperBound
                        plainStart = cursor
                        continue
                    }
                }
            }
            cursor = source.index(after: cursor)
        }
        flushPlain(upTo: source.endIndex)
        return result
    }

    private static func codeRun(_ code: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var run = AttributedString("\u{2009}\u{2060}\(code)\u{2060}\u{2009}")
        run.font = .system(size: size * 0.88, weight: .medium, design: .monospaced)
        run.foregroundColor = palette.fg
        run.backgroundColor = palette.codePill
        return run
    }

    private static func boldRun(_ text: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var run = AttributedString(text)
        run.font = .system(size: size, weight: .semibold)
        if isWorkerTag(text) {
            run.foregroundColor = palette.accentText
        }
        return run
    }

    private static func isWorkerTag(_ text: String) -> Bool {
        let utf8 = text.utf8
        var dashIdx: String.UTF8View.Index?
        var prefixLen = 0
        var i = utf8.startIndex
        while i < utf8.endIndex {
            let b = utf8[i]
            if b == 0x2D {
                dashIdx = i
                break
            }
            guard b >= 0x41 && b <= 0x5A else { return false }
            prefixLen += 1
            i = utf8.index(after: i)
        }
        guard prefixLen >= 2, let dash = dashIdx else { return false }
        var j = utf8.index(after: dash)
        guard j < utf8.endIndex else { return false }
        while j < utf8.endIndex {
            let b = utf8[j]
            guard b >= 0x30 && b <= 0x39 else { return false }
            j = utf8.index(after: j)
        }
        return true
    }
}

struct CodeBlockView: View {
    let language: String
    let code: String

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @State private var didCopy = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)

        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "code" : language)
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .foregroundStyle(palette.fgSubtle)
                Spacer()
                copyButton
            }
            .padding(.leading, 14)
            .padding(.trailing, 6)
            .frame(height: 34)

            Hairline()

            codeText
        }
        .background(palette.recessed, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    @ViewBuilder
    private var codeText: some View {
        let text = Text(code)
            .font(.system(size: 13, design: .monospaced))
            .foregroundStyle(palette.fg)
            .lineSpacing(3)
            .padding(14)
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
