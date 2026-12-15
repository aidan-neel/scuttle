import Foundation

public struct ThreadAttachment: Codable, Sendable, Equatable {
    public let id: String?
    public let kind: String?
    public let name: String
    public let mimeType: String?
    public let sizeBytes: Int?

    public var imageID: String? {
        guard kind == "image" || mimeType?.hasPrefix("image/") == true else { return nil }
        return id
    }
}

public struct PhotoUpload: Sendable, Identifiable, Equatable {
    public enum Format: String, Sendable { case png, jpeg, gif, webp }

    public let id = UUID()
    public let data: Data
    let format: Format

    public init(data: Data, format: Format) {
        self.data = data
        self.format = format
    }
}

extension EnvironmentClient {
    func uploadPhoto(_ photo: PhotoUpload) async throws -> ThreadAttachment {
        guard !photo.data.isEmpty, photo.data.count <= 20 * 1024 * 1024 else {
            throw APIError(statusCode: 413, message: "Choose a photo up to 20 MB.")
        }

        let boundary = UUID().uuidString
        let type = photo.format.rawValue
        let filename = "photo-\(photo.id.uuidString).\(type)"
        var body = Data("--\(boundary)\r\n".utf8)
        body.append(Data("Content-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\n".utf8))
        body.append(Data("Content-Type: image/\(type)\r\n\r\n".utf8))
        body.append(photo.data)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))

        var request = try makeRequest("/api/attachments", method: "POST")
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let response = try await transport.send(request)
        try validate(response)
        let attachment = try JSONDecoder().decode(ThreadAttachment.self, from: response.data)
        guard attachment.imageID?.isEmpty == false else {
            throw APIError(statusCode: 0, message: "The machine did not confirm the photo upload.")
        }

        return attachment
    }

    func uploadPhotos(_ photos: [PhotoUpload]) async throws -> [ThreadAttachment]? {
        guard !photos.isEmpty else { return nil }
        var uploaded: [ThreadAttachment] = []

        do {
            for photo in photos {
                uploaded.append(try await uploadPhoto(photo))
            }
            return uploaded
        } catch {
            for id in uploaded.compactMap(\.imageID) {
                try? await requestVoid(attachmentPath(id), method: "DELETE")
            }
            throw error
        }
    }

    private func attachmentPath(_ id: String) throws -> String {
        guard !id.isEmpty, id.utf8.count <= 256, id.utf8.allSatisfy({
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95
        }) else {
            throw APIError(statusCode: 400, message: "Invalid photo reference.")
        }

        return "/api/attachments/\(id)"
    }

    func photoData(_ id: String) async throws -> Data {
        let request = try makeRequest(attachmentPath(id), method: "GET")
        let response = try await transport.send(request)
        try validate(response)
        return response.data
    }
}

extension ScuttleStore {
    public func photoData(_ id: String, environmentId: String) async throws -> Data {
        let client = try await clientForEnvironment(environmentId)
        return try await client.photoData(id)
    }
}
