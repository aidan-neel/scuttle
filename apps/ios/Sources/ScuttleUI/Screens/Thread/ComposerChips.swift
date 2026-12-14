import ScuttleCore
import SwiftUI
#if os(iOS)
import PhotosUI
import Vision
#endif

struct ContextChipRow: View {
    let store: ScuttleStore
    @Binding var context: ThreadDraft
    let project: Project?
    let branches: [String]
    @Binding var mode: ComposerMode
    let manage: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if size >= .xxxLarge {
            HorizontalStrip { chips }
        } else {
            chips
        }
    }

    private var chips: some View {
        HStack(spacing: 6) {
            ActionMenu {
                ForEach(store.environments) { env in
                    let route = store.connections[env.id]?.transport.chipText ?? "Offline"
                    Button("\(prefs.name(env)) · \(route)") { Task { await store.selectEnvironment(env.id) } }
                }
                Divider()
                Button("Manage environments…", action: manage)
            } label: {
                HStack(spacing: 5) {
                    OnlineDot(online: store.activeEnvironment?.isOnline == true)
                    Text(store.activeEnvironment.map(prefs.name) ?? "Environment")
                    Image(systemName: "chevron.down").font(.caption2).foregroundStyle(palette.fgSubtle)
                }.chip(palette)
            }
            ActionMenu {
                ForEach(store.activeWorkspace.localThreadProjects) { item in
                    Button(item.name) {
                        context.projectId = item.id
                        context.branch = nil
                    }
                }
                if !branches.isEmpty {
                    Menu("Branch from…") {
                        ForEach(branches, id: \.self) { branch in
                            Button(branch) { context.branch = branch }
                        }
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "folder").font(.caption)
                    Text(project?.name ?? "Project")
                    if let branch = context.branch ?? project?.defaultBranch {
                        Text("· \(branch)").font(.caption.monospaced()).foregroundStyle(palette.fgSubtle)
                            .layoutPriority(-1)
                    }
                }.chip(palette)
            }
            .layoutPriority(-1)
            ModeChip(mode: $mode, height: 32)
        }
        .lineLimit(1)
    }
}

struct ModeChip: View {
    @Binding var mode: ComposerMode
    let height: CGFloat
    var inheritedRuntime: String?
    var isUsingInherited = false
    var onSelectInherited: (() -> Void)?
    @Environment(\.palette) private var palette

    private var inheritedLabel: String? {
        switch inheritedRuntime {
        case "full-access": return "Full"
        case "auto-accept-edits": return "Edits"
        default: return nil
        }
    }

    private var selection: Binding<ComposerMode?> {
        Binding(
            get: { isUsingInherited && inheritedLabel != nil ? nil : mode },
            set: { option in
                if let option { mode = option } else { onSelectInherited?() }
            })
    }

    var body: some View {
        ActionMenu {
            Picker("Mode", selection: selection) {
                if let inheritedLabel {
                    Text(inheritedLabel).tag(ComposerMode?.none)
                }
                ForEach(ComposerMode.allCases, id: \.self) { option in
                    Text(option.rawValue).tag(Optional(option))
                }
            }.pickerStyle(.inline)
        } label: {
            HStack(spacing: 4) {
                Image(systemName: "bolt.fill").font(.caption2)
                Text(selection.wrappedValue?.rawValue ?? inheritedLabel ?? mode.rawValue)
            }.chip(palette, height: height)
        }
    }
}

private extension View {
    func chip(_ palette: ScuttlePalette, height: CGFloat = 32) -> some View {
        font(.footnote.weight(.medium)).lineLimit(1)
            .padding(.horizontal, 10).frame(minHeight: height)
            .background(palette.chipFill, in: Capsule())
            .contentShape(Rectangle().inset(by: -3))
    }
}

struct AttachmentMenu: View {
    @Binding var text: String
    @Environment(\.palette) private var palette
    #if os(iOS)
    @State private var photo: PhotosPickerItem?
    @State private var file = false
    @State private var message: String?
    #endif

    var body: some View {
        ActionMenu {
            #if os(iOS)
            PhotosPicker(selection: $photo, matching: .images) { Label("Photo (extract text)", systemImage: "photo") }
            Button("Text file", systemImage: "doc") { file = true }
            Button("Paste diff", systemImage: "doc.on.clipboard") {
                if let diff = UIPasteboard.general.string { append(diff) }
            }
            #endif
        } label: {
            Image(systemName: "plus").frame(width: 36, height: 36)
                .background(palette.chipFill, in: Circle()).contentShape(Rectangle().inset(by: -4))
        }
        .accessibilityLabel("Add context")
        #if os(iOS)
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
        .task(id: photo) {
            guard let photo else { return }
            defer { self.photo = nil }
            do {
                guard let data = try await photo.loadTransferable(type: Data.self) else {
                    message = "Couldn’t read this photo."
                    return
                }
                append(try await Self.recognize(data))
            } catch { message = error.localizedDescription }
        }
        .alert("Couldn’t add context", isPresented: Binding(get: { message != nil }, set: { _ in message = nil })) {
            Button("OK") {}
        } message: {
            Text(message ?? "")
        }
        #endif
    }

    #if os(iOS)
    nonisolated private static func recognize(_ data: Data) async throws -> String {
        let request = VNRecognizeTextRequest()
        try VNImageRequestHandler(data: data).perform([request])
        return request.results?.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n") ?? ""
    }

    private func append(_ value: String) {
        guard !value.isEmpty, value.utf8.count <= 65536 else {
            message = "Choose readable text up to 64 KB."
            return
        }
        text += (text.isEmpty ? "" : "\n\n") + value
    }
    #endif
}
