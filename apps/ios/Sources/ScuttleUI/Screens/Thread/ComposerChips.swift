import ScuttleCore
import SwiftUI
#if os(iOS)
import PhotosUI
import UIKit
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
    @Binding var photos: [PhotoUpload]
    @Binding var loadingPhotos: Bool
    @Environment(\.palette) private var palette
    #if os(iOS)
    @State private var pickingPhoto = false
    @State private var file = false
    @State private var message: String?
    #endif

    var body: some View {
        ActionMenu {
            #if os(iOS)
            Button("Photos", icon: .image) { pickingPhoto = true }.disabled(photos.count >= 8)
            Button("File", icon: .file) { file = true }
            Button("Paste", icon: .clipboard) {
                if let image = UIPasteboard.general.image, let data = image.pngData() {
                    if photos.count < 8 {
                        Task { await attach(data) }
                    } else {
                        message = "Attach up to eight photos at a time."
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
            PhotoPickerSheet(limit: 8 - photos.count) { items in
                loadingPhotos = true
                Task {
                    defer { loadingPhotos = false }
                    do {
                        var loaded: [PhotoUpload] = []
                        for item in items {
                            guard let data = try await item.loadTransferable(type: Data.self) else {
                                throw PhotoError.unreadable
                            }
                            loaded.append(try await PhotoDecoder.prepare(data))
                        }
                        photos.append(contentsOf: loaded)
                    } catch { message = error.localizedDescription }
                }
            }
            .presentationBackground(palette.sidebar)
            .presentationDragIndicator(.hidden)
            .presentationDetents([.medium, .large])
        }
        .fileImporter(isPresented: $file, allowedContentTypes: [.text, .sourceCode, .json]) { result in
            do {
                let url = try result.get()
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                let handle = try FileHandle(forReadingFrom: url)
                defer { try? handle.close() }
                let data = try handle.read(upToCount: 65537) ?? Data()
                append(String(decoding: data, as: UTF8.self))
            } catch { message = error.localizedDescription }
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
    private func attach(_ data: Data) async {
        loadingPhotos = true
        defer { loadingPhotos = false }
        do {
            photos.append(try await PhotoDecoder.prepare(data))
        } catch { message = error.localizedDescription }
    }
    #endif
}
