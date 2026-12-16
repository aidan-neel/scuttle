import ScuttleCore
import SwiftUI

struct CreateBotSheet: View {
    let store: ScuttleStore
    let onCreated: (String?, String) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var shape: BotShapeKind = .cloud
    @State private var color = "teal"
    @State private var environmentId: String?
    @State private var projectId: WorkspacePool.Entry.ID?
    @State private var chosenModel: ModelChoice?
    @State private var chosenEffort: String?
    @State private var useGlobalContext = false
    @State private var pickingModel = false
    @State private var busy = false
    @State private var error: String?

    private var machines: [WorkspacePool.Target] { WorkspacePool(store).targets }
    private var machineId: String? { projectId?.environment ?? environmentId ?? machines.first?.id }
    private var pool: WorkspacePool { WorkspacePool(store, environmentId: machineId) }
    private var targetWorkspace: WorkspaceSnapshot { pool.catalog(for: projectId) }
    private var target: WorkspacePool.Target? { pool.target(for: projectId, model: activeModel) }

    private var activeModel: ModelChoice? {
        if let chosenModel { return chosenModel }
        let choices = targetWorkspace.modelChoices.filter { !prefs.isHiddenModel($0.id) }
        let pref = prefs.preferred("model")
        return choices.first { $0.id == pref } ?? choices.first
    }

    var body: some View {
        SheetScaffold(title: "New bot") {
            VStack(alignment: .leading, spacing: 18) {
                BotIdentityFields(name: $name, shape: $shape, color: $color)

                GroupedSection(title: "Setup") {
                    if machines.count > 1 || (machineId != nil && pool.targets.isEmpty) {
                        environmentRow
                        Hairline(leadingInset: 16)
                    }
                    ActionMenu {
                        ProjectOptions(pool: pool, selection: $projectId)
                    } label: {
                        setupRow("Project", value: pool.title(projectId))
                    }
                    Hairline(leadingInset: 16)
                    modelRow
                    Hairline(leadingInset: 16)
                    HStack(spacing: 10) {
                        Text("Global Scuttle context")
                        Spacer(minLength: 8)
                        ScuttleSwitch(isOn: useGlobalContext) {
                            useGlobalContext.toggle()
                        }
                        .accessibilityLabel("Global Scuttle context")
                    }
                    .font(.geist(size: 17))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 50)
                }

                if target == nil {
                    Text("No available machine for this project and model.")
                        .font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
                } else if let error {
                    Text(error)
                        .font(.geist(.footnote))
                        .foregroundStyle(palette.danger)
                        .opacity(busy ? 0 : 1)
                        .accessibilityHidden(busy)
                }

                BotSubmitButton(title: busy ? "Creating bot…" : "Create bot") {
                    await create()
                }
                .disabled(!canCreate)
            }
            .foregroundStyle(palette.fg)
        }
        .disabled(busy)
        .interactiveDismissDisabled(busy)
        .sheet(isPresented: $pickingModel) {
            ModelPickerSheet(workspace: targetWorkspace, selected: activeModel, effort: chosenEffort) { picked, effort in
                chosenModel = picked
                chosenEffort = effort
            }
            .environment(prefs)
            .scuttleSheet(palette: palette, size: .full)
        }
        .onChange(of: machineId) { resetModel() }
        .onChange(of: projectId) { resetModel() }
    }

    private func resetModel() {
        chosenModel = nil
        chosenEffort = nil
        error = nil
    }

    private func machineName(_ machine: WorkspacePool.Target) -> String {
        store.environments.first { $0.id == machine.id }.map(prefs.name) ?? machine.name
    }

    private var environmentRow: some View {
        ActionMenu {
            ForEach(machines, id: \.id) { machine in
                Button {
                    guard machine.id != machineId else { return }
                    projectId = nil
                    environmentId = machine.id
                } label: {
                    if machine.id == machineId {
                        Label(machineName(machine), icon: .check)
                    } else {
                        Text(machineName(machine))
                    }
                }
            }
        } label: {
            setupRow("Environment", value: pool.targets.first.map(machineName) ?? "Unavailable")
        }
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
                ScuttleIcon(.chevronRight, size: 14).foregroundStyle(palette.fgFaint)
            }
            .font(.geist(size: 17))
            .padding(.horizontal, 16)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
    }

    private func setupRow(_ title: String, value: String) -> some View {
        HStack {
            Text(title)
            Spacer()
            Text(value).foregroundStyle(palette.fgSubtle).lineLimit(1)
            ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
        }
        .font(.geist(size: 17))
        .padding(.horizontal, 16)
        .frame(minHeight: 50)
        .contentShape(Rectangle())
    }

    private var canCreate: Bool {
        !busy && !trimmedName.isEmpty && target != nil
    }

    private var trimmedName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func create() async {
        guard !busy, !trimmedName.isEmpty, let envId = target?.id else { return }
        busy = true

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
            let created = try await store.createAgent(
                name: trimmedName,
                avatar: BotAvatar(shape: shape.rawValue, color: color),
                projectId: projectId?.project,
                modelSelection: selection,
                useGlobalContext: useGlobalContext,
                environmentId: envId
            )
            Haptics.success(enabled: store.preferences.hapticsEnabled)

            if let threadId = created.threadId {
                onCreated(envId, threadId)
            } else {
                dismiss()
            }
        } catch {
            busy = false
            self.error = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}

struct BotIdentityFields: View {
    @Binding var name: String
    @Binding var shape: BotShapeKind
    @Binding var color: String
    @Environment(\.palette) private var palette

    private let colors = ["teal", "blue", "amber", "red", "violet", "pink", "green", "orange", "yellow", "brown", "white", "gray"]

    var body: some View {
        nameField
        avatarPicker
    }

    private var avatarPicker: some View {
        VStack(spacing: 18) {
            BotIdenticonView(avatar: BotAvatar(shape: shape.rawValue, color: color), size: 72, mood: .idle)
                .frame(maxWidth: .infinity)
                .padding(.top, 4)
                .accessibilityHidden(true)

            LazyVGrid(columns: gridColumns(7), spacing: 6) {
                ForEach(BotShapeKind.allCases, id: \.self, content: shapeButton)
            }

            LazyVGrid(columns: gridColumns(6), spacing: 2) {
                ForEach(colors, id: \.self, content: swatchButton)
            }
        }
        .padding(16)
        .background(palette.panel, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .strokeBorder(palette.edge, lineWidth: 1)
        }
    }

    private func gridColumns(_ count: Int) -> [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: 6), count: count)
    }

    private func shapeButton(_ kind: BotShapeKind) -> some View {
        let selected = kind == shape
        let cell = RoundedRectangle(cornerRadius: 12, style: .continuous)
        return Button {
            shape = kind
        } label: {
            BotIdenticonView(avatar: BotAvatar(shape: kind.rawValue, color: color), size: 26, mood: .idle)
                .frame(maxWidth: .infinity, minHeight: 42)
                .background(selected ? palette.raised : .clear, in: cell)
                .overlay {
                    if selected { cell.strokeBorder(palette.fg, lineWidth: 1.5) }
                }
                .contentShape(cell)
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(kind.rawValue.capitalized)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func swatchButton(_ swatch: String) -> some View {
        let selected = swatch == color
        return Button {
            color = swatch
        } label: {
            Circle()
                .fill(BotSwatch(named: swatch).body)
                .frame(width: 28, height: 28)
                .padding(4)
                .overlay {
                    if selected { Circle().strokeBorder(palette.fg, lineWidth: 2) }
                }
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(swatch.capitalized)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var nameField: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        return TextField("Name", text: $name, prompt: Text("Name").foregroundStyle(palette.fgSubtle))
            .autocorrectionDisabled()
            .submitLabel(.done)
            .textFieldStyle(.plain)
            .font(.geist(size: 17))
            .foregroundStyle(palette.fg)
            .padding(.horizontal, 16)
            .padding(.vertical, 13)
            .background(palette.panel, in: shape)
            .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.75) }
    }
}

struct BotSubmitButton: View {
    let title: String
    let action: @MainActor () async -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button {
            Task { await action() }
        } label: {
            Text(title)
                .font(.geist(size: 17, weight: .medium))
                .foregroundStyle(palette.onPrimary)
                .frame(maxWidth: .infinity, minHeight: 50)
                .scuttlePrimaryButton(in: Capsule())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.97))
    }
}
