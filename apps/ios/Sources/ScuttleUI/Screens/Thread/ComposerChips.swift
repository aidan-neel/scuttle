import ScuttleCore
import SwiftUI
#if os(iOS)
import PhotosUI
import UIKit
import UniformTypeIdentifiers
#endif

struct DraftContextMenu: View {
    let pool: WorkspacePool
    @Binding var selection: WorkspacePool.Entry.ID?

    @Environment(\.palette) private var palette

    var body: some View {
        ActionMenu {
            ProjectOptions(pool: pool, selection: $selection)
        } label: {
            HStack(spacing: 7) {
                Text(selection == nil ? "Project" : pool.title(selection))
                    .font(.geist(size: 15, weight: .medium))
                    .foregroundStyle(palette.fg)
                ScuttleIcon(.chevronDown, size: 14)
                    .foregroundStyle(palette.fgSubtle)
            }
            .lineLimit(1)
            .padding(.horizontal, 14)
            .frame(height: 44)
            .scuttleGlass(in: Capsule())
            .contentShape(Capsule())
        }
        .accessibilityLabel("Project")
        .accessibilityValue(pool.title(selection))
    }
}

struct AttachmentMenu: View {
    @Binding var text: String
    @Binding var uploads: [AttachmentUpload]
    @Binding var loadingUploads: Bool
    @Environment(\.palette) private var palette
    #if os(iOS)
    @State private var pickingPhoto = false
    @State private var file = false
    @State private var message: String?
    #endif

    var body: some View {
        ActionMenu {
            #if os(iOS)
            Button("Photos", icon: .image) { pickingPhoto = true }.disabled(uploads.count >= 8)
            Button("Attach File", icon: .file) { file = true }.disabled(uploads.count >= 8)
            Button("Paste", icon: .clipboard) {
                if let image = UIPasteboard.general.image, let data = image.pngData() {
                    if uploads.count < 8 {
                        Task { await attach(data) }
                    } else {
                        message = "Choose up to eight attachments at a time."
                    }
                } else if let value = UIPasteboard.general.string {
                    append(value)
                }
            }
            #endif
        } label: {
            ScuttleIcon(.plus, size: 23)
                .foregroundStyle(palette.fg)
                .frame(width: 36, height: 36)
                .background(palette.chipFill, in: Circle())
                .contentShape(Circle().inset(by: -4))
        }
        .accessibilityLabel("Add context")
        #if os(iOS)
        .sheet(isPresented: $pickingPhoto) {
            PhotoPickerSheet(limit: 8 - uploads.count) { items in
                loadingUploads = true
                Task {
                    defer { loadingUploads = false }
                    do {
                        var loaded: [AttachmentUpload] = []
                        for item in items {
                            guard let data = try await item.loadTransferable(type: Data.self) else {
                                throw PhotoError.unreadable
                            }
                            loaded.append(try await PhotoDecoder.prepare(data))
                        }
                        uploads.append(contentsOf: loaded)
                    } catch { message = error.localizedDescription }
                }
            }
            .presentationBackground(palette.sidebar)
            .presentationDragIndicator(.hidden)
            .presentationDetents([.medium, .large])
        }
        .fileImporter(isPresented: $file, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            Task { @MainActor in
                loadingUploads = true
                defer { loadingUploads = false }

                do {
                    let urls = try result.get()
                    guard urls.count + uploads.count <= 8 else {
                        message = "Choose up to eight attachments at a time."
                        return
                    }

                    var files: [AttachmentUpload] = []
                    for url in urls {
                        files.append(try await Self.readFile(url))
                    }

                    uploads.append(contentsOf: files)
                } catch { message = error.localizedDescription }
            }
        }
        .alert("Couldn’t attach", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(message ?? "") }
        #endif
    }

    private func append(_ chunk: String) {
        let trimmed = chunk.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        text = text.isEmpty ? trimmed : text + "\n\n" + trimmed
    }

    #if os(iOS)
    nonisolated private static func readFile(_ url: URL) async throws -> AttachmentUpload {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }

        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let data = try handle.read(upToCount: AttachmentUpload.limit + 1) ?? Data()
        let type = UTType(filenameExtension: url.pathExtension)
        let mime = type?.preferredMIMEType ?? "application/octet-stream"
        let file = AttachmentUpload(data: data, name: url.lastPathComponent, mimeType: mime)
        try file.validate()

        if file.isImage {
            return try await PhotoDecoder.prepare(data, name: file.name)
        }

        return file
    }

    private func attach(_ data: Data) async {
        loadingUploads = true
        defer { loadingUploads = false }
        do {
            uploads.append(try await PhotoDecoder.prepare(data))
        } catch { message = error.localizedDescription }
    }
    #endif
}
