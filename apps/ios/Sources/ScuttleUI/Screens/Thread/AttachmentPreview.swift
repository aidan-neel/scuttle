import ImageIO
import QuickLook
import ScuttleCore
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
#endif

struct AttachmentPreview: View {
    let id: String
    let name: String
    let size: String?
    let image: Bool
    var compact = false
    let load: @MainActor () async throws -> Data

    @State private var preview: URL?
    @State private var loading = false
    @State private var errorMessage: String?
    #if os(iOS)
    @State private var share: URL?
    #endif

    private static let cache: NSCache<NSString, NSData> = {
        let cache = NSCache<NSString, NSData>()
        cache.totalCostLimit = 48 * 1024 * 1024
        return cache
    }()

    var body: some View {
        Button(action: open) {
            if image {
                PhotoTile(id: id, size: compact ? 148 : 280, fit: !compact, load: data)
            } else {
                FileLabel(name: name, size: size)
            }
        }
        .accessibilityLabel("Open \(name)")
        .buttonStyle(PressableStyle())
        .disabled(loading)
        .overlay { if loading { ProgressView() } }
        .quickLookPreview($preview)
        .onChange(of: preview) { old, _ in removeTemporaryFile(old) }
        #if os(iOS)
        .sheet(isPresented: Binding(get: { share != nil }, set: { if !$0 { share = nil } })) {
            if let share { ShareFile(url: share) }
        }
        .onChange(of: share) { old, _ in removeTemporaryFile(old) }
        #endif
        .alert("Couldn’t open attachment", isPresented: Binding(
            get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: { Text(errorMessage ?? "") }
    }

    private func data() async throws -> Data {
        if image, let cached = Self.cache.object(forKey: id as NSString) {
            return cached as Data
        }

        let bytes = try await load()
        if image {
            Self.cache.setObject(bytes as NSData, forKey: id as NSString, cost: bytes.count)
        }

        return bytes
    }

    private func open() {
        loading = true
        Task {
            defer { loading = false }

            do {
                let bytes = try await data()
                let url = try await Self.temporaryFile(bytes, name: name, image: image)
                #if os(iOS)
                if !QLPreviewController.canPreview(url as NSURL) {
                    share = url
                    return
                }
                #endif
                preview = url
            } catch { errorMessage = error.localizedDescription }
        }
    }

    nonisolated private static func temporaryFile(_ bytes: Data, name: String, image: Bool) async throws -> URL {
        var filename = (name as NSString).lastPathComponent

        if filename.isEmpty || filename == "." || filename == ".." || filename == "/" {
            filename = "Attachment"
        }

        if image, let source = CGImageSourceCreateWithData(bytes as CFData, nil),
           let type = CGImageSourceGetType(source) as String?,
           let ext = UTType(type)?.preferredFilenameExtension {
            filename = (filename as NSString).deletingPathExtension + "." + ext
        }

        let temporary = FileManager.default.temporaryDirectory
        let directory = temporary.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        let url = directory.appending(component: filename)

        do {
            try bytes.write(to: url, options: .atomic)
            return url
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
    }

    private func removeTemporaryFile(_ url: URL?) {
        guard let url else { return }
        try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
    }
}

#if os(iOS)
private struct ShareFile: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
#endif
