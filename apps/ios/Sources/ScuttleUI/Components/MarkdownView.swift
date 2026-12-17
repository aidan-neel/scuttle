import ScuttleCore
import SwiftUI

struct MarkdownView: View {
    let text: String
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(MarkdownParser.parse(text)) { block in
                MarkdownBlockView(block: block, inBubble: false, palette: palette)
                    .equatable()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension View {
    func messageMenu(_ text: String, label: String = "Copy") -> some View {
        self.contextMenu {
            Button { Clipboard.copy(text) } label: {
                Label(label, systemImage: "doc.on.doc")
            }
        }
        .accessibilityAction(named: Text(label)) { Clipboard.copy(text) }
    }
}

struct MarkdownBubbleView: View, Equatable {
    static let textInset: CGFloat = 14

    let blocks: [MarkdownBlock]
    let source: String
    let mergesTop: Bool
    let mergesBottom: Bool
    let palette: ScuttlePalette

    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.blocks == rhs.blocks
            && lhs.source == rhs.source
            && lhs.mergesTop == rhs.mergesTop
            && lhs.mergesBottom == rhs.mergesBottom
            && lhs.palette == rhs.palette
    }

    static func shape(top: Bool, bottom: Bool) -> UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: top ? 8 : 18,
            bottomLeadingRadius: bottom ? 8 : 18,
            bottomTrailingRadius: 18,
            topTrailingRadius: 18,
            style: .continuous
        )
    }

    var body: some View {
        let shape = Self.shape(top: mergesTop, bottom: mergesBottom)

        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(blocks) { block in
                    MarkdownBlockView(block: block, inBubble: true, palette: palette)
                        .equatable()
                }
            }
            .padding(.horizontal, Self.textInset)
            .padding(.vertical, 10)
            .background(palette.bubble, in: shape)
            #if os(iOS)
            .contentShape(.contextMenuPreview, shape)
            #endif
            .messageMenu(source)

            Spacer(minLength: 0)
        }
    }
}

struct MarkdownBlockView: View, Equatable {
    @Environment(\.entityKeys) private var keys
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
            prose(text, size: inBubble ? 17.5 : 18, expandWidth: !inBubble)
        case .heading(_, let level, let text):
            prose(text, size: level <= 1 ? 22 : 19.5, expandWidth: !inBubble, heading: true)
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
                            .font(.geist(size: 18, weight: .bold))
                            .foregroundStyle(palette.fgSubtle)
                        prose(item, size: inBubble ? 17.5 : 18, expandWidth: !inBubble)
                    }
                }
            }
        case .quote(_, let text):
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 1)
                    .fill(palette.edgeStrong)
                    .frame(width: 2)
                prose(text, size: 17, expandWidth: !inBubble)
                    .foregroundStyle(palette.fgMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func prose(_ text: String, size: CGFloat, expandWidth: Bool, heading: Bool = false) -> some View {
        let sections = InlineMarkdown.sections(MarkdownInline.parse(text, keys: keys))

        return VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                switch section {
                case .prose(let runs):
                    Text(InlineMarkdown.attributed(runs, palette: palette, size: size))
                        .font(.geist(size: size, weight: heading ? .medium : .regular))
                        .foregroundStyle(palette.fg)
                        .lineSpacing(5)
                        .fixedSize(horizontal: false, vertical: true)
                case .image(let alt, let source):
                    MarkdownImageView(alt: alt, source: source)
                }
            }
        }
        .frame(maxWidth: expandWidth ? .infinity : nil, alignment: .leading)
    }
}

@MainActor
enum InlineMarkdown {
    private static let maxCacheEntries = 512

    private struct CacheKey: Hashable {
        let source: [MarkdownInline]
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
        attributed(MarkdownInline.parse(source), palette: palette, size: size)
    }

    static func attributed(_ source: [MarkdownInline], palette: ScuttlePalette, size: CGFloat) -> AttributedString {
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

    enum Section {
        case prose([MarkdownInline])
        case image(String, MarkdownImage)
    }

    static func sections(_ runs: [MarkdownInline]) -> [Section] {
        var sections: [Section] = []
        var prose: [MarkdownInline] = []

        for run in runs {
            guard case .image(let alt, let source) = run else {
                prose.append(run)
                continue
            }

            if !prose.isEmpty { sections.append(.prose(prose)) }
            prose = []
            sections.append(.image(alt, source))
        }

        if !prose.isEmpty { sections.append(.prose(prose)) }
        return sections
    }

    private static func buildAttributed(
        _ source: [MarkdownInline], palette: ScuttlePalette, size: CGFloat
    ) -> AttributedString {
        var result = AttributedString()
        var bold = false

        for run in source {
            switch run {
            case .strong:
                bold.toggle()
            case .text(let text):
                result.append(bold ? boldRun(text, palette: palette, size: size) : AttributedString(text))
            case .code(let code):
                result.append(codeRun(code, palette: palette, size: size))
            case .link(let label, let destination):
                var link = AttributedString(label)
                link.link = URL(string: destination)
                link.foregroundColor = palette.accentText
                link.font = .geist(size: size, weight: .semibold)
                result.append(link)
            case .image(let alt, _):
                result.append(AttributedString(alt))
            }
        }

        return result
    }

    private static func codeRun(_ code: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var run = AttributedString("\u{2009}\u{2060}\(code)\u{2060}\u{2009}")
        run.font = .geist(size: size * 0.88, weight: .medium, mono: true)
        run.foregroundColor = palette.fg
        run.backgroundColor = palette.codePill
        return run
    }

    private static func boldRun(_ text: String, palette: ScuttlePalette, size: CGFloat) -> AttributedString {
        var run = AttributedString(text)
        run.font = .geist(size: size, weight: .semibold)
        return run
    }
}

struct CodeBlockView: View {
    let language: String
    let code: String

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)

        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "code" : language)
                    .font(.geist(size: 12.5, weight: .medium, mono: true))
                    .foregroundStyle(palette.fgSubtle)
                Spacer()
            }
            .padding(.leading, 14)
            .padding(.trailing, 6)
            .frame(minHeight: 34)

            Hairline()

            codeText
        }
        .background(palette.recessed, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    @ViewBuilder
    private var codeText: some View {
        let text = Text(code)
            .font(.geist(size: 14.5, mono: true))
            .foregroundStyle(palette.fg)
            .lineSpacing(3)
            .padding(14)
            .messageMenu(code, label: "Copy code")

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

}
