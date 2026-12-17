import Foundation

public struct ThreadLinkTarget: Sendable, Equatable, Hashable, Identifiable {
    public let environmentId: String?
    public let threadId: String

    public var id: String {
        if let environmentId { return "\(environmentId)/\(threadId)" }
        return threadId
    }

    public init(environmentId: String? = nil, threadId: String) {
        self.environmentId = environmentId
        self.threadId = threadId
    }

    public init?(url: URL) {
        self.init(raw: url.absoluteString)
    }

    public init?(string: String) {
        self.init(raw: string)
    }

    public init?(raw: String) {
        self.init(raw: raw, prefix: "scuttle-thread://")
    }

    init?(raw: String, prefix: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.lowercased().hasPrefix(prefix) else { return nil }
        let rest = String(trimmed.dropFirst(prefix.count))
        guard !rest.isEmpty, !rest.hasSuffix("/"), !rest.contains("?"), !rest.contains("#") else {
            return nil
        }

        let rawSegments = rest.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard rawSegments.count == 1 || rawSegments.count == 2 else { return nil }
        var segments: [String] = []
        for rawSegment in rawSegments {
            guard let decoded = rawSegment.removingPercentEncoding,
                  Self.isValidSegment(decoded) else {
                return nil
            }
            segments.append(decoded)
        }

        if segments.count == 2 {
            self.init(environmentId: segments[0], threadId: segments[1])
        } else {
            self.init(environmentId: nil, threadId: segments[0])
        }
    }

    public static func parse(_ raw: String) -> ThreadLinkTarget? {
        ThreadLinkTarget(raw: raw)
    }

    public var urlString: String {
        urlString(prefix: "scuttle-thread://")
    }

    func urlString(prefix: String) -> String {
        let encodedThread = Self.encodeSegment(threadId)
        if let environmentId {
            return "\(prefix)\(Self.encodeSegment(environmentId))/\(encodedThread)"
        }
        return "\(prefix)\(encodedThread)"
    }

    public var url: URL? {
        URL(string: urlString)
    }

    private static let safeCharacters = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
    )

    private static func encodeSegment(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: safeCharacters) ?? value
    }

    private static func isValidSegment(_ value: String) -> Bool {
        guard !value.isEmpty, value != ".", value != ".." else { return false }
        for scalar in value.unicodeScalars {
            if scalar == "/" || scalar == "\\" || scalar == "\0" { return false }
            if scalar.properties.isWhitespace || scalar.properties.generalCategory == .control {
                return false
            }
        }
        return true
    }
}
