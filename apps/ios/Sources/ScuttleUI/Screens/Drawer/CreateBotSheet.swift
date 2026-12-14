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
    @State private var color = "mint"
    @State private var projectId: String?
    @State private var chosenModel: ModelChoice?
    @State private var chosenEffort: String?
    @State private var pickingModel = false
    @State private var busy = false
    @State private var error: String?

    private let colors = ["mint", "sky", "amber", "coral", "violet", "pink", "green", "orange", "teal", "white"]

    private var activeModel: ModelChoice? {
        if let chosenModel { return chosenModel }
        let choices = store.activeWorkspace.modelChoices
        let pref = prefs.preferred("model")
        return choices.first { $0.id == pref } ?? choices.first
    }

    var body: some View {
        SheetScaffold(title: "New bot") {
            VStack(alignment: .leading, spacing: 18) {
                if let error {
                    Text(error).font(.footnote).foregroundStyle(palette.danger)
                }

                avatarPicker

                GroupedSection(title: "Identity") {
                    VStack(alignment: .leading, spacing: 10) {
                        TextField("Name (e.g. Scuttle Engineer)", text: $name)
                            .textFieldStyle(.plain)
                            .font(.subheadline)
                            .padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        TextField("Purpose (optional)", text: $purpose)
                            .textFieldStyle(.plain)
                            .font(.subheadline)
                            .padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        TextField("Instructions (optional)", text: $instructions, axis: .vertical)
                            .textFieldStyle(.plain)
                            .font(.subheadline)
                            .lineLimit(2...5)
                            .padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    .padding(12)
                }

                GroupedSection(title: "Setup") {
                    if store.environments.count > 1 {
                        ActionMenu {
                            ForEach(store.environments) { env in
                                Button(prefs.name(env)) { Task { await store.selectEnvironment(env.id) } }
                            }
                        } label: {
                            setupRow("Machine", value: store.activeEnvironment.map(prefs.name) ?? "Default")
                        }
                        Hairline(leadingInset: 14)
                    }

                    let projects = store.activeWorkspace.localThreadProjects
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

                    Button {
                        pickingModel = true
                    } label: {
                        HStack(spacing: 8) {
                            Text("Model")
                            Spacer()
                            if let model = activeModel {
                                ProviderBrandMark(kind: model.selection.providerKind, size: 15)
                                Text(model.label).foregroundStyle(palette.fgSubtle).lineLimit(1)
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

                Button {
                    Task { await create() }
                } label: {
                    Text(busy ? "Creating bot…" : "Create bot")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(
                            LinearGradient(
                                colors: [palette.primaryTop, palette.primaryFill],
                                startPoint: .top, endPoint: .bottom
                            ),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                        )
                        .foregroundStyle(palette.onPrimary)
                }
                .buttonStyle(LiquidGlassPressStyle(scale: 0.97))
                .disabled(busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .foregroundStyle(palette.fg)
        }
        .sheet(isPresented: $pickingModel) {
            ModelPickerSheet(store: store, selected: activeModel, effort: chosenEffort) { picked, effort in
                chosenModel = picked
                chosenEffort = effort
            }
            .environment(prefs)
            .scuttleSheet(palette: palette, detents: [.medium, .large])
        }
    }

    private var avatarPicker: some View {
        VStack(spacing: 14) {
            BotIdenticonView(avatar: BotAvatar(shape: shape.rawValue, color: color), size: 72, mood: .idle)
                .frame(maxWidth: .infinity)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(BotShapeKind.allCases, id: \.self) { kind in
                        let selected = kind == shape
                        Button {
                            shape = kind
                            Haptics.selection(enabled: store.preferences.hapticsEnabled)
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
                        .buttonStyle(LiquidGlassPressStyle())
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
                            Haptics.selection(enabled: store.preferences.hapticsEnabled)
                        } label: {
                            Circle()
                                .fill(BotSwatch(named: swatch).body)
                                .frame(width: 24, height: 24)
                                .padding(3)
                                .overlay {
                                    if selected {
                                        Circle().strokeBorder(palette.fg, lineWidth: 2)
                                    }
                                }
                        }
                        .buttonStyle(LiquidGlassPressStyle())
                    }
                }
                .padding(.horizontal, 2)
            }
        }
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
        guard !trimmedName.isEmpty else { return }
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
            let envId = store.activeEnvironmentId
            let created = try await store.createAgent(
                name: trimmedName,
                purpose: trimmedPurpose.isEmpty ? nil : trimmedPurpose,
                instructionsMd: trimmedInstructions.isEmpty ? nil : trimmedInstructions,
                avatar: BotAvatar(shape: shape.rawValue, color: color),
                projectId: projectId,
                modelSelection: selection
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
