import Foundation

public enum MarkdownImage: Hashable, Sendable {
    case attachment(String)
    case local(String)
    case remote(String)

    init?(_ source: String) {
        let prefix = "/api/attachments/"
        if source.hasPrefix(prefix) {
            let id = String(source.dropFirst(prefix.count).prefix { $0 != "?" })
            guard validAttachmentID(id) else { return nil }
            self = .attachment(id)
        } else if isLocalImagePath(source) {
            self = .local(source)
        } else if let url = URL(string: source), url.scheme == "https", url.host != nil,
                  url.user == nil, url.password == nil {
            self = .remote(source)
        } else {
            return nil
        }
    }
}

public enum MarkdownInline: Hashable, Sendable {
    case text(String)
    case code(String)
    case link(String, String)
    case image(String, MarkdownImage)
    case strong

    public var entity: EntityLink? {
        guard case .link(_, let destination) = self else { return nil }
        return EntityLink(destination)
    }

    public static func references(in blocks: [MarkdownBlock], keys: [String: EntityLink]) -> [EntityLink] {
        var seen: Set<EntityLink> = []
        var result: [EntityLink] = []

        for block in blocks {
            let lines: [String]
            switch block {
            case .code: continue
            case .paragraph(_, let text), .heading(_, _, let text), .quote(_, let text): lines = [text]
            case .list(_, let items): lines = items
            }

            for line in lines {
                let links = parse(line, keys: keys).compactMap(\.entity)
                result.append(contentsOf: links.filter { seen.insert($0).inserted })
            }
        }

        return result
    }

    private static let token = try! NSRegularExpression(pattern: [
        #"(`+)([\s\S]*?)\1"#,
        #"(!?)\[([^\]\n]{0,512})\]\(((?:[^\s()]|\([^\s()]*\))+)\)"#,
        #"https?://[^\s<>]+"#,
        #"scuttle-(?:thread|issue)://[\w%~-]+(?:/[\w%~-]+)?"#,
        #"(?<![\p{L}\p{N}_\-/\\.@#=&?%~$])[A-Z]{2,10}-[0-9]+(?![\p{L}\p{N}_/\\]|[\-.@:=]+[\p{L}\p{N}_])"#,
        #"\*\*"#
    ].joined(separator: "|"))

    public static func parse(
        _ text: String, keys: [String: EntityLink] = [:], userMessage: Bool = false
    ) -> [Self] {
        var runs: [Self] = []
        var cursor = text.startIndex
        var strongStart: Int?

        for match in token.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let range = Range(match.range, in: text) else { continue }
            let raw = String(text[range])
            func group(_ index: Int) -> String? {
                Range(match.range(at: index), in: text).map { String(text[$0]) }
            }

            let run: Self
            if let code = group(2) {
                guard !userMessage else { continue }
                run = .code(code)
            } else if let label = group(4), let destination = group(5) {
                if group(3) == "!" {
                    guard !userMessage, let image = MarkdownImage(destination) else { continue }
                    run = .image(label, image)
                } else {
                    guard EntityLink(destination) != nil || destination.hasPrefix("https://")
                        || destination.hasPrefix("http://") else { continue }
                    run = .link(label, destination)
                }
            } else if let target = keys[raw] ?? EntityLink(raw) {
                run = .link(keys[raw] == nil ? target.id : raw, target.urlString)
            } else if !userMessage && raw == "**" {
                run = .strong
            } else {
                continue
            }

            if cursor < range.lowerBound { runs.append(.text(String(text[cursor..<range.lowerBound]))) }
            if run == .strong { strongStart = strongStart == nil ? runs.count : nil }
            runs.append(run)
            cursor = range.upperBound
        }

        if let strongStart { runs[strongStart] = .text("**") }
        if cursor < text.endIndex { runs.append(.text(String(text[cursor...]))) }

        return runs
    }
}
