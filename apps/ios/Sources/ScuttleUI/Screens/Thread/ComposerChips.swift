import ScuttleCore
import SwiftUI
#if os(iOS)
import PhotosUI
import Vision
#endif

struct DraftContextStrip: View {
    let store: ScuttleStore
    @Binding var context: ThreadDraft
    let project: Project?
    let branches: [String]
    let manage: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette

    var body: some View {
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
                        .fontWeight(.medium)
                }
                .foregroundStyle(palette.fgMuted)
            }

            if !store.activeWorkspace.localThreadProjects.isEmpty {
                Text("·").foregroundStyle(palette.fgFaint)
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
                        Text(project?.name ?? "No project")
                        if let branch = context.branch ?? project?.defaultBranch {
                            Text("· \(branch)").monospaced().foregroundStyle(palette.fgSubtle)
                        }
                        Image(systemName: "chevron.down")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(palette.fgFaint)
                    }
                    .foregroundStyle(palette.fgMuted)
                }
            }
            Spacer(minLength: 0)
        }
        .font(.system(size: 12.5))
        .lineLimit(1)
        .padding(.horizontal, 6)
        .padding(.bottom, 2)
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
            Image(systemName: "plus")
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(palette.fgMuted)
                .frame(width: 34, height: 34)
                .background(palette.chipFill, in: Circle())
                .contentShape(Rectangle().inset(by: -4))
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
