import ScuttleCore
import SwiftUI
#if os(iOS)
import PhotosUI
import Vision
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
            .scuttleGlassControl(in: Capsule())
            .contentShape(Capsule())
        }
        .accessibilityLabel("Project")
        .accessibilityValue(pool.title(selection))
    }
}

struct AttachmentMenu: View {
    @Binding var text: String
    @Environment(\.palette) private var palette
    #if os(iOS)
    @State private var pickingPhoto = false
    @State private var photo: PhotosPickerItem?
    @State private var file = false
    @State private var message: String?
    #endif

    var body: some View {
        ActionMenu {
            #if os(iOS)
            Button("Photo", icon: .image) { pickingPhoto = true }
            Button("File", icon: .file) { file = true }
            Button("Paste", icon: .clipboard) {
                if let value = UIPasteboard.general.string { append(value) }
            }
            #endif
        } label: {
            ScuttleIcon(.plus, size: 23)
                .foregroundStyle(palette.fg)
                .frame(width: 36, height: 36)
                .contentShape(Circle().inset(by: -4))
        }
        .accessibilityLabel("Add context")
        #if os(iOS)
        .photosPicker(isPresented: $pickingPhoto, selection: $photo, matching: .images)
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
        .onChange(of: photo) {
            guard let item = photo else { return }
            photo = nil
            Task { await recognize(item) }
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
    private func recognize(_ item: PhotosPickerItem) async {
        do {
            guard let data = try await item.loadTransferable(type: Data.self) else { return }
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            try VNImageRequestHandler(data: data).perform([request])
            let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
            if lines.isEmpty { message = "No readable text found in that image." }
            append(lines.joined(separator: "\n"))
        } catch { message = error.localizedDescription }
    }
    #endif
}
