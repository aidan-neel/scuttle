import Foundation

public struct ThreadAttachment: Codable, Sendable, Equatable {
    public let id: String?
    public let kind: String?
    public let name: String
    public let path: String?
    public let content: String?
    public let mimeType: String?
    public let sizeBytes: Int?

    public var isImage: Bool { kind == "image" || mimeType?.hasPrefix("image/") == true }
    public var imageID: String? { isImage ? id : nil }
    public var fileID: String? { isImage ? nil : id }
    public var formattedSize: String? { sizeBytes.map(attachmentSize) }
}

public struct AssistantAttachment: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let mimeType: String
    public let sizeBytes: Int
    public let caption: String?

    public var isImage: Bool { mimeType.hasPrefix("image/") }
    public var formattedSize: String { attachmentSize(sizeBytes) }
}

private func attachmentSize(_ bytes: Int) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
}
