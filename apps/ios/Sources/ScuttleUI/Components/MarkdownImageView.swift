import ScuttleCore
import SwiftUI

extension EnvironmentValues {
    @Entry var entityKeys: [String: EntityLink] = [:]
    @Entry var transcriptStore: ScuttleStore?
    @Entry var transcriptEnvironment: String?
}

struct MarkdownImageView: View {
    let alt: String
    let source: MarkdownImage
    @Environment(\.transcriptStore) private var store
    @Environment(\.transcriptEnvironment) private var environment

    var body: some View {
        AttachmentPreview(
            id: "\(environment ?? "")/\(source)", name: alt.isEmpty ? "Image" : alt,
            size: nil, image: true, load: load
        )
    }

    private func load() async throws -> Data {
        if case .remote(let address) = source, let url = URL(string: address) {
            return try await Self.remoteImage(url)
        }

        guard let store, let environment else { throw PhotoError.unreadable }
        switch source {
        case .attachment(let id):
            return try await store.attachmentData(id, environmentId: environment)
        case .local(let path):
            return try await store.localImageData(path, environmentId: environment)
        case .remote:
            throw PhotoError.unreadable
        }
    }

    nonisolated private static func remoteImage(_ url: URL) async throws -> Data {
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpShouldHandleCookies = false
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.mimeType?.hasPrefix("image/") == true,
              http.expectedContentLength <= Int64(AttachmentUpload.limit) else { throw PhotoError.unreadable }

        var data = Data()
        for try await byte in bytes {
            guard data.count < AttachmentUpload.limit else { throw PhotoError.unreadable }
            data.append(byte)
        }

        return data
    }
}
