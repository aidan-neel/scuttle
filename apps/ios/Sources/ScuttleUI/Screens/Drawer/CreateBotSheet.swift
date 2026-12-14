import ScuttleCore
import SwiftUI

struct CreateBotSheet: View {
    let store: ScuttleStore
    let onCreated: (String?, String) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var purpose = ""
    @State private var instructions = ""
    @State private var shape: BotShapeKind = .cloud
    @State private var color = "teal"
    @State private var selectedEnvId: String?
    @State private var projectId: String?
    @State private var chosenModel: ModelChoice?
    @State private var chosenEffort: String?
    @State private var pickingModel = false
    @State private var managingEnvironments = false
    @State private var busy = false
    @State private var error: String?

    private let colors = ["teal", "blue", "amber", "red", "violet", "pink", "green", "orange", "yellow", "brown", "white", "gray"]

    private var targetEnvId: String? {
        selectedEnvId ?? store.activeEnvironmentId ?? store.environments.first?.id
    }

    private var targetEnv: LinkedEnvironment? {
        guard let id = targetEnvId else { return store.activeEnvironment }
        return store.environments.first { $0.id == id }
    }

    private var targetWorkspace: WorkspaceSnapshot {
        targetEnvId.flatMap { store.connections[$0]?.workspace } ?? WorkspaceSnapshot()
    }

    private var activeModel: ModelChoice? {
        if let chosenModel { return chosenModel }
        let choices = targetWorkspace.modelChoices.filter { !prefs.isHiddenModel($0.id) }
        let pref = prefs.preferred("model")
        return choices.first { $0.id == pref } ?? choices.first
    }

    var body: some View {
        SheetScaffold(title: "New bot") {
            VStack(alignment: .leading, spacing: 18) {
                avatarPicker

                VStack(alignment: .leading, spacing: 10) {
                    botInput("Name (e.g. Scuttle Engineer)", text: $name)
                    botInput("Purpose (optional)", text: $purpose)
                    botInput("Instructions (optional)", text: $instructions, multiline: true)
                }

                GroupedSection(title: "Setup") {
                    ActionMenu {
                        ForEach(store.environments) { env in
                            let state = env.isOnline ? "Online" : "Offline"
                            Button("\(prefs.name(env)) · \(state)") {
                                guard env.id != targetEnvId else { return }
                                selectedEnvId = env.id
                                projectId = nil
                                chosenModel = nil
                                chosenEffort = nil
                                error = nil
                            }
                        }
                        if !store.environments.isEmpty { Divider() }
                        Button("Manage environments…", systemImage: "desktopcomputer") {
                            managingEnvironments = true
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Text("Environment")
                            Spacer()
                            if let env = targetEnv {
                                OnlineDot(online: env.isOnline)
                                Text(prefs.name(env)).foregroundStyle(palette.fgSubtle).lineLimit(1)
                            } else {
                                Text("Select environment").foregroundStyle(palette.warning).lineLimit(1)
                            }
                            Image(systemName: "chevron.down").font(.caption2).foregroundStyle(palette.fgFaint)
                        }
                        .font(.subheadline)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 46)
                        .contentShape(Rectangle())
                    }
                    Hairline(leadingInset: 14)

                    let projects = targetWorkspace.localThreadProjects
                    if !projects.isEmpty {
                        ActionMenu {
                            Button("Auto") { projectId = nil }
                            ForEach(projects) { item in
                                Button(item.name) { projectId = item.id }
                            }
                        } label: {
                            let label = projects.first { $0.id == projectId }?.name ?? projects.first?.name ?? "Auto"
                            setupRow("Project", value: label)
                        }
                        Hairline(leadingInset: 14)
                    }

                    modelRow
                }

                if let env = targetEnv, !env.isOnline {
                    HStack {
                        Text("\(prefs.name(env)) is offline. Choose another environment or refresh.")
                            .foregroundStyle(palette.fgMuted)
                        Spacer()
                        Button("Refresh") {
                            Task { await store.refreshAccountAndWorkspaces() }
                        }
                        .foregroundStyle(palette.accentText)
                        .buttonStyle(PressableStyle())
                    }
                    .font(.subheadline)
                } else if let error {
                    Text(error).font(.footnote).foregroundStyle(palette.danger)
                }

                Button {
                    Task { await create() }
                } label: {
                    Text(busy ? "Creating bot…" : "Create bot")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.onPrimary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .scuttlePrimaryButton(in: Capsule())
                }
                .buttonStyle(PressableStyle(pressedScale: 0.97))
                .disabled(busy || targetEnv?.isOnline != true || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .foregroundStyle(palette.fg)
        }
        .sheet(isPresented: $pickingModel) {
            ModelPickerSheet(workspace: targetWorkspace, selected: activeModel, effort: chosenEffort) { picked, effort in
                chosenModel = picked
                chosenEffort = effort
            }
            .environment(prefs)
            .scuttleSheet(palette: palette, detents: [.medium, .large])
        }
        .sheet(isPresented: $managingEnvironments) {
            EnvironmentsSheet(store: store)
                .environment(prefs)
                .scuttleSheet(palette: palette, detents: [.medium, .large])
        }
    }

    private var avatarPicker: some View {
        VStack(spacing: 14) {
            BotIdenticonView(avatar: BotAvatar(shape: shape.rawValue, color: color), size: 60, mood: .idle)
                .frame(maxWidth: .infinity)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(BotShapeKind.allCases, id: \.self) { kind in
                        let selected = kind == shape
                        Button {
                            shape = kind
                        } label: {
                            BotIdenticonView(avatar: BotAvatar(shape: kind.rawValue, color: color), size: 30, mood: .idle)
                                .frame(width: 40, height: 40)
                                .background(
                                    selected ? palette.raised : palette.panel,
                                    in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                                )
                                .overlay {
                                    if selected {
                                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                                            .strokeBorder(palette.accent, lineWidth: 1.5)
                                    }
                                }
                        }
                        .buttonStyle(PressableStyle())
                        .accessibilityLabel(kind.rawValue.capitalized)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 2)
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(colors, id: \.self) { swatch in
                        let selected = swatch == color
                        Button {
                            color = swatch
                        } label: {
                            Circle()
                                .fill(BotSwatch(named: swatch).body)
                                .frame(width: 26, height: 26)
                                .padding(3)
                                .overlay {
                                    if selected {
                                        Circle().strokeBorder(palette.fg, lineWidth: 2)
                                    }
                                }
                                .frame(width: 34, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(PressableStyle())
                        .accessibilityLabel(swatch.capitalized)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 2)
            }
        }
    }

    private func botInput(_ placeholder: String, text: Binding<String>, multiline: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return TextField(
            placeholder,
            text: text,
            prompt: Text(placeholder).foregroundStyle(palette.fgSubtle),
            axis: multiline ? .vertical : .horizontal
        )
        .textFieldStyle(.plain)
        .font(.system(size: 15.5))
        .foregroundStyle(palette.fg)
        .lineLimit(multiline ? 3...6 : 1...1)
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(palette.panel, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.75) }
    }

    private var modelRow: some View {
        Button {
            pickingModel = true
        } label: {
            HStack(spacing: 8) {
                Text("Model")
                Spacer()
                if let model = activeModel {
                    ProviderBrandMark(kind: model.selection.providerKind, size: 15)
                    Text(model.displayLabel(effort: chosenEffort))
                        .foregroundStyle(palette.fgSubtle)
                        .lineLimit(1)
                } else {
                    Text("Default").foregroundStyle(palette.fgSubtle)
                }
                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(palette.fgFaint)
            }
            .font(.subheadline)
            .padding(.horizontal, 14)
            .frame(minHeight: 46)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
    }

    private func setupRow(_ title: String, value: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            Text(value).foregroundStyle(palette.fgSubtle).lineLimit(1)
            Image(systemName: "chevron.down").font(.caption2).foregroundStyle(palette.fgFaint)
        }
        .font(.subheadline)
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
        .contentShape(Rectangle())
    }

    private func create() async {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !trimmedName.isEmpty, let envId = targetEnv?.id else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            var selection = activeModel?.selection
            if let base = selection, let chosenEffort {
                selection = ModelSelection(
                    providerId: base.providerId,
                    providerKind: base.providerKind,
                    model: base.model,
                    effort: chosenEffort.isEmpty ? nil : chosenEffort
                )
            }
            let trimmedPurpose = purpose.trimmingCharacters(in: .whitespacesAndNewlines)
            let trimmedInstructions = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
            let created = try await store.createAgent(
                name: trimmedName,
                purpose: trimmedPurpose.isEmpty ? nil : trimmedPurpose,
                instructionsMd: trimmedInstructions.isEmpty ? nil : trimmedInstructions,
                avatar: BotAvatar(shape: shape.rawValue, color: color),
                projectId: projectId,
                modelSelection: selection,
                environmentId: envId
            )
            Haptics.success(enabled: store.preferences.hapticsEnabled)
            dismiss()
            if let threadId = created.threadId {
                onCreated(envId, threadId)
            }
        } catch {
            self.error = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}
