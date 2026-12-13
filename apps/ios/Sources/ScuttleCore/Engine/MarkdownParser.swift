import Foundation

public enum MarkdownBlock: Sendable, Equatable, Identifiable {
    case paragraph(id: Int, text: String)
    case heading(id: Int, level: Int, text: String)
    case code(id: Int, language: String, code: String)
    case list(id: Int, items: [String])
    case quote(id: Int, text: String)

    public var id: Int {
        switch self {
        case .paragraph(let id, _),
             .heading(let id, _, _),
             .code(let id, _, _),
             .list(let id, _),
             .quote(let id, _):
            return id
        }
    }
}

private final class CachedBlocks: NSObject {
    let blocks: [MarkdownBlock]
    init(_ blocks: [MarkdownBlock]) { self.blocks = blocks }
}

public enum MarkdownParser {
    private nonisolated(unsafe) static let cache: NSCache<NSString, CachedBlocks> = {
        let c = NSCache<NSString, CachedBlocks>()
        c.countLimit = 128
        return c
    }()

    public static func clearCache() {
        cache.removeAllObjects()
    }

    public static func parse(_ text: String) -> [MarkdownBlock] {
        guard !text.isEmpty else { return [] }
        let key = text as NSString
        if let hit = cache.object(forKey: key) {
            return hit.blocks
        }

        var blocks: [MarkdownBlock] = []
        var nextId = 0
        var paragraphLines: [String] = []
        var quoteLines: [String] = []
        var listItems: [String] = []

        var inFence = false
        var fenceLang = ""
        var fenceLines: [String] = []

        func flushParagraph() {
            guard !paragraphLines.isEmpty else { return }
            blocks.append(.paragraph(id: nextId, text: paragraphLines.joined(separator: "\n")))
            nextId += 1
            paragraphLines.removeAll(keepingCapacity: true)
        }

        func flushQuote() {
            guard !quoteLines.isEmpty else { return }
            blocks.append(.quote(id: nextId, text: quoteLines.joined(separator: "\n")))
            nextId += 1
            quoteLines.removeAll(keepingCapacity: true)
        }

        func flushList() {
            guard !listItems.isEmpty else { return }
            blocks.append(.list(id: nextId, items: listItems))
            nextId += 1
            listItems.removeAll(keepingCapacity: true)
        }

        func flushAll() {
            flushParagraph()
            flushQuote()
            flushList()
        }

        for rawLine in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : String(rawLine)
            let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })

            if inFence {
                if trimmed.hasPrefix("```") {
                    blocks.append(.code(id: nextId, language: fenceLang, code: fenceLines.joined(separator: "\n")))
                    nextId += 1
                    fenceLines.removeAll(keepingCapacity: true)
                    fenceLang = ""
                    inFence = false
                } else {
                    fenceLines.append(line)
                }
                continue
            }

            if trimmed.hasPrefix("```") {
                flushAll()
                inFence = true
                fenceLang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                continue
            }

            if trimmed.isEmpty {
                flushAll()
                continue
            }

            if let heading = parseHeading(line) {
                flushAll()
                blocks.append(.heading(id: nextId, level: heading.level, text: heading.text))
                nextId += 1
                continue
            }

            if trimmed.hasPrefix(">") {
                flushParagraph()
                flushList()
                let after = trimmed.dropFirst()
                let body = after.hasPrefix(" ") ? String(after.dropFirst()) : String(after)
                quoteLines.append(body)
                continue
            }

            if let item = parseListItem(trimmed) {
                flushParagraph()
                flushQuote()
                listItems.append(item)
                continue
            }

            flushQuote()
            flushList()
            paragraphLines.append(line)
        }

        if inFence {
            blocks.append(.code(id: nextId, language: fenceLang, code: fenceLines.joined(separator: "\n")))
        } else {
            flushAll()
        }

        cache.setObject(CachedBlocks(blocks), forKey: key)
        return blocks
    }

    private static func parseHeading(_ line: String) -> (level: Int, text: String)? {
        guard line.hasPrefix("#") else { return nil }
        var level = 0
        var idx = line.startIndex
        while level < 3 && idx < line.endIndex && line[idx] == "#" {
            level += 1
            idx = line.index(after: idx)
        }
        guard idx < line.endIndex && line[idx] == " " else { return nil }
        let title = String(line[line.index(after: idx)...]).trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty else { return nil }
        return (level, title)
    }

    private static func parseListItem(_ trimmed: Substring) -> String? {
        guard trimmed.count >= 2 else { return nil }
        let first = trimmed.first
        let second = trimmed[trimmed.index(after: trimmed.startIndex)]
        if (first == "-" || first == "*" || first == "+") && second == " " {
            return String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespaces)
        }

        var idx = trimmed.startIndex
        var digits = 0
        while digits < 4 && idx < trimmed.endIndex && trimmed[idx].isNumber {
            digits += 1
            idx = trimmed.index(after: idx)
        }
        if digits > 0 && idx < trimmed.endIndex && (trimmed[idx] == "." || trimmed[idx] == ")") {
            let next = trimmed.index(after: idx)
            if next < trimmed.endIndex && trimmed[next] == " " {
                return String(trimmed[trimmed.index(after: next)...]).trimmingCharacters(in: .whitespaces)
            }
        }
        return nil
    }
}
