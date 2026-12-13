import ScuttleCore
import SwiftUI

struct NewThreadSheet: View {
    let store: ScuttleStore
    let onCreated: (String) -> Void

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var prompt = ""
    @State private var projectId: String?
    @State private var modelId: String?
    @State private var isBusy = false
    @State private var errorMessage: String?
    @State private var createdThreadId: String?

    var body: some View {
        SheetScaffold(title: "New thread", subtitle: "Runs on \(store.activeEnvironment?.name ?? "your machine").") {
            VStack(alignment: .leading, spacing: 20) {
                if !store.environments.isEmpty {
                    picker(
                        title: "Environment",
                        rows: store.environments.map { env in
                            PickerRow(
                                id: env.id,
                                title: env.name,
                                detail: store.connections[env.id]?.transport.chipText ?? (env.isOnline ? "Online" : "Offline")
                            )
                        },
                        selection: store.activeEnvironmentId
                    ) { envId in
                        guard envId != store.activeEnvironmentId else { return }
                        projectId = nil
                        modelId = nil
                        Task { await store.selectEnvironment(envId) }
                    }
                }

                VStack(spacing: 10) {
                    ScuttleField(placeholder: "Title", text: $title, systemImage: "text.alignleft")
                    ScuttleField(placeholder: "First message (optional)", text: $prompt, systemImage: "bubble.left")
                }

                picker(title: "Project", rows: projects.map { PickerRow(id: $0.id, title: $0.name, detail: $0.defaultBranch) }, selection: selectedProjectId) {
                    projectId = $0
                }

                picker(title: "Model", rows: choices.map { PickerRow(id: $0.id, title: $0.label, detail: $0.selection.providerKind.capitalized) }, selection: selectedChoice?.id) {
                    modelId = $0
                }

                if let errorMessage {
                    Label(errorMessage, systemImage: "exclamationmark.circle")
                        .font(.system(size: 13))
                        .foregroundStyle(palette.warning)
                }

                Button {
                    Task { await create() }
                } label: {
                    Text(isBusy ? "Creating…" : "Create Thread")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(isBusy || selectedProjectId == nil || selectedChoice == nil)
            }
        }
    }

    private struct PickerRow: Identifiable {
        let id: String
        let title: String
        let detail: String
    }

    private var projects: [Project] {
        store.activeWorkspace.projects
    }

    private var choices: [ModelChoice] {
        store.activeWorkspace.modelChoices
    }

    private var selectedProjectId: String? {
        projectId ?? projects.first?.id
    }

    private var selectedChoice: ModelChoice? {
        choices.first { $0.id == modelId } ?? choices.first
    }

    private func picker(title: String, rows: [PickerRow], selection: String?, onSelect: @escaping (String) -> Void) -> some View {
        GroupedSection(title: title) {
            if rows.isEmpty {
                Text("Nothing available on this machine")
                    .font(.system(size: 14))
                    .foregroundStyle(palette.fgFaint)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
            }
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                if index > 0 {
                    Hairline(leadingInset: 14)
                }
                Button {
                    Haptics.selection(enabled: store.preferences.hapticsEnabled)
                    onSelect(row.id)
                } label: {
                    HStack(spacing: 10) {
                        Text(row.title)
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(palette.fg)
                        Text(row.detail)
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(palette.fgFaint)
                        Spacer()
                        Image(systemName: "checkmark")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(palette.accent)
                            .opacity(row.id == selection ? 1 : 0)
                    }
                    .padding(.horizontal, 14)
                    .frame(minHeight: 46)
                }
                .buttonStyle(RowButtonStyle())
                .accessibilityAddTraits(row.id == selection ? .isSelected : [])
            }
        }
    }

    private func create() async {
        guard !isBusy, let projectId = selectedProjectId, let choice = selectedChoice else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        let firstMessage = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let threadTitle = trimmedTitle.isEmpty ? String(firstMessage.prefix(60)) : trimmedTitle

        do {
            let threadId: String
            if let existing = createdThreadId {
                threadId = existing
            } else {
                let detail = try await store.createThread(
                    projectId: projectId,
                    title: threadTitle.isEmpty ? "New thread" : threadTitle,
                    model: choice.selection
                )
                createdThreadId = detail.thread.id
                threadId = detail.thread.id
            }
            if !firstMessage.isEmpty {
                try await store.sendTurn(threadId: threadId, prompt: firstMessage, modelSelection: choice.selection)
            }
            Haptics.success(enabled: store.preferences.hapticsEnabled)
            dismiss()
            onCreated(threadId)
        } catch {
            errorMessage = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}
