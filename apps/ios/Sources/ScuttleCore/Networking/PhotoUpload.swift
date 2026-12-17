import Foundation

public struct AttachmentUpload: Sendable, Identifiable, Equatable {
    public enum Format: String, Sendable { case png, jpeg, gif, webp }
    public static let limit = 20 * 1024 * 1024

    public let id = UUID()
    public let data: Data
    public let name: String
    public let mimeType: String
    public var isImage: Bool { mimeType.hasPrefix("image/") }
    public var formattedSize: String { attachmentSize(data.count) }

    public init(data: Data, format: Format) {
        self.data = data
        name = "photo-\(id.uuidString).\(format.rawValue)"
        mimeType = "image/\(format.rawValue)"
    }

    public init(data: Data, name: String, mimeType: String) {
        self.data = data
        self.name = name
        self.mimeType = mimeType
    }

    public func validate() throws {
        guard !data.isEmpty, data.count <= Self.limit else {
            throw APIError(statusCode: 413, message: "Choose a nonempty file up to 20 MB.")
        }

        guard !name.isEmpty, name.rangeOfCharacter(from: .controlCharacters) == nil,
              mimeType.wholeMatch(of: #/[A-Za-z0-9.+_-]+\/[A-Za-z0-9.+_-]+/#) != nil else {
            throw APIError(statusCode: 400, message: "Invalid filename or file type. Choose another file.")
        }
    }
}

public typealias PhotoUpload = AttachmentUpload

extension EnvironmentClient {
    public func uploadFile(_ file: AttachmentUpload) async throws -> ThreadAttachment {
        try file.validate()
        let boundary = UUID().uuidString
        let filename = file.name.replacingOccurrences(of: #"[\\/\"]"#, with: "_", options: .regularExpression)
        var body = Data("--\(boundary)\r\n".utf8)
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\n".utf8))
        body.append(Data("Content-Type: \(file.mimeType)\r\n\r\n".utf8))
        body.append(file.data)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        var request = try makeRequest("/api/attachments", method: "POST")
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let response = try await transport.send(request)
        try validate(response)
        let attachment = try JSONDecoder().decode(ThreadAttachment.self, from: response.data)
        guard let id = attachment.id, validAttachmentID(id) else {
            throw APIError(statusCode: 502, message: "The machine did not confirm the upload. Try again.")
        }

        return attachment
    }

    public func uploadAttachments(_ files: [AttachmentUpload]) async throws -> [ThreadAttachment]? {
        guard !files.isEmpty else { return nil }
        var uploaded: [ThreadAttachment] = []

        do {
            for file in files {
                uploaded.append(try await uploadFile(file))
            }

            return uploaded
        } catch {
            for id in uploaded.compactMap(\.id) {
                try? await requestVoid("/api/attachments/\(id)", method: "DELETE")
            }
            throw error
        }
    }

    public func attachmentData(_ id: String) async throws -> Data {
        guard validAttachmentID(id) else {
            throw APIError(statusCode: 400, message: "Invalid attachment reference.")
        }

        return try await download("/api/attachments/\(id)")
    }

    func localImageData(_ path: String) async throws -> Data {
        guard isLocalImagePath(path) else {
            throw APIError(statusCode: 400, message: "Invalid local image reference.")
        }

        return try await download(path)
    }

    private func download(_ path: String) async throws -> Data {
        let response = try await transport.send(makeRequest(path, method: "GET"))
        try validate(response)

        return response.data
    }
}

func validAttachmentID(_ value: String) -> Bool {
    value.wholeMatch(of: #/[A-Za-z0-9_-]{1,256}/#) != nil
}

func isLocalImagePath(_ path: String) -> Bool {
    path.wholeMatch(of: #/\/api\/threads\/[A-Za-z0-9_-]{1,256}\/local-image\?path=[^\s#]+/#) != nil
}

extension ScuttleStore {
    public func attachmentData(_ id: String, environmentId: String) async throws -> Data {
        let client = try await clientForEnvironment(environmentId)
        return try await client.attachmentData(id)
    }

    public func localImageData(_ path: String, environmentId: String) async throws -> Data {
        let client = try await clientForEnvironment(environmentId)
        return try await client.localImageData(path)
    }
}
