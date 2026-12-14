import ScuttleCore
import SwiftUI
#if os(iOS)
import PhotosUI
import Vision
#endif

struct DraftContextMenu: View {
    let store: ScuttleStore
    @Binding var projectId: String?
    let project: Project?
    let manage: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette

    var body: some View {
        let projects = store.activeWorkspace.localThreadProjects

        ActionMenu {
            Section("Machine") {
                ForEach(store.environments) { env in
                    let route = store.connections[env.id]?.transport.chipText ?? "Offline"
                    Button {
                        Task { await store.selectEnvironment(env.id) }
                    } label: {
                        if env.id == store.activeEnvironmentId {
                            Label("\(prefs.name(env)) · \(route)", systemImage: "checkmark")
                        } else {
                            Text("\(prefs.name(env)) · \(route)")
                        }
                    }
                }
                Button("Manage environments…", systemImage: "desktopcomputer", action: manage)
            }
            if !projects.isEmpty {
                Section("Project") {
                    ForEach(projects) { item in
                        Button {
                            projectId = item.id
                        } label: {
                            if item.id == project?.id {
                                Label(item.name, systemImage: "checkmark")
                            } else {
                                Text(item.name)
                            }
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 7) {
                OnlineDot(online: store.activeEnvironment?.isOnline == true)
                Text(label)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.fg)
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(palette.fgSubtle)
            }
            .lineLimit(1)
            .padding(.horizontal, 14)
            .frame(height: 44)
            .scuttleGlassControl(in: Capsule())
            .contentShape(Capsule())
        }
        .accessibilityLabel("Machine and project")
        .accessibilityValue(label)
    }

    private var label: String {
        let machine = store.activeEnvironment.map(prefs.name) ?? "No machine"
        guard let project else { return machine }
        return store.environments.count > 1 ? "\(project.name) · \(machine)" : project.name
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
            Button("Photo", systemImage: "photo") { pickingPhoto = true }
            Button("File", systemImage: "doc") { file = true }
            Button("Paste", systemImage: "doc.on.clipboard") {
                if let value = UIPasteboard.general.string { append(value) }
            }
            #endif
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 19, weight: .regular))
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
