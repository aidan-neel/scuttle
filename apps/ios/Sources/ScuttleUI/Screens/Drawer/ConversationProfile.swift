import ScuttleCore
import SwiftUI

struct BotActions: ViewModifier {
    let store: ScuttleStore
    let entry: UnifiedBot
    let profile: () -> Void
    let onDelete: () -> Void

    @State private var renaming = false
    @State private var deleting = false
    @State private var name = ""
    @State private var error: String?

    func body(content: Content) -> some View {
        content
            .contextMenu {
                Button("Profile", icon: .user, action: profile)
                Button(pinned ? "Unpin" : "Pin", icon: pinned ? .pinSolid : .pin, action: togglePin)
                Button("Rename", icon: .pencil) {
                    name = entry.bot.name
                    renaming = true
                }
                Button(role: .destructive) { deleting = true } label: { Label("Delete", icon: .trash) }
            }
            .alert("Rename bot", isPresented: $renaming) {
                TextField("Name", text: $name).autocorrectionDisabled()
                Button("Save") { rename() }
                    .disabled(trimmed.isEmpty || trimmed == entry.bot.name)
                Button("Cancel", role: .cancel) {}
            }
            .confirmationDialog("Remove this bot?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Remove bot", role: .destructive) { delete() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This removes the bot, its conversation, and its memory from Scuttle.")
            }
            .alert("Couldn’t update bot", isPresented: Binding(
                get: { error != nil }, set: { if !$0 { error = nil } }
            )) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(error ?? "")
            }
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var pinned: Bool { entry.bot.pinned == true }

    private func togglePin() {
        let next = !pinned
        Task {
            do {
                try await store.updateAgent(id: entry.bot.id, pinned: next, environmentId: entry.envId)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func rename() {
        let newName = trimmed
        Task {
            do {
                try await store.updateAgent(id: entry.bot.id, name: newName, avatar: nil, environmentId: entry.envId)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func delete() {
        Task {
            do {
                try await store.deleteAgent(entry.bot, environmentId: entry.envId)
                onDelete()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

struct BotProfileSheet: View {
    let store: ScuttleStore
    let entry: UnifiedBot

    @Environment(\.dismiss) private var dismiss
    @Environment(\.palette) private var palette
    @State private var name: String
    @State private var shape: BotShapeKind
    @State private var color: String
    @State private var useGlobalContext: Bool
    @State private var editingGlobalContext = false
    @State private var saving = false
    @State private var error: String?

    init(store: ScuttleStore, entry: UnifiedBot) {
        self.store = store
        self.entry = entry
        let avatar = entry.bot.avatar ?? BotAvatar()
        _name = State(initialValue: entry.bot.name)
        _shape = State(initialValue: BotShapeKind(avatarShape: avatar.shape))
        _color = State(initialValue: avatar.color)
        _useGlobalContext = State(initialValue: entry.bot.useGlobalContext ?? false)
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var editedAvatar: BotAvatar? {
        let original = entry.bot.avatar ?? BotAvatar()
        guard shape != BotShapeKind(avatarShape: original.shape) || color != original.color else { return nil }
        return BotAvatar(shape: shape.rawValue, color: color)
    }

    private var useGlobalContextChanged: Bool {
        useGlobalContext != (entry.bot.useGlobalContext ?? false)
    }

    private var hasChanges: Bool {
        trimmed != entry.bot.name || editedAvatar != nil || useGlobalContextChanged
    }

    var body: some View {
        SheetScaffold(title: "Bot profile") {
            VStack(spacing: 16) {
                BotIdentityFields(name: $name, shape: $shape, color: $color)

                GroupedSection(title: "Agent settings") {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Global Scuttle context")
                                .font(.geist(.subheadline))
                                .foregroundStyle(palette.fg)
                            Text("Include the shared context in every turn")
                                .font(.geist(.caption))
                                .foregroundStyle(palette.fgSubtle)
                        }
                        Spacer(minLength: 8)
                        ScuttleSwitch(isOn: useGlobalContext) {
                            useGlobalContext.toggle()
                        }
                        .accessibilityLabel("Global Scuttle context")
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    Hairline(leadingInset: 14)
                    Button {
                        editingGlobalContext = true
                    } label: {
                        HStack {
                            Text("Shared global context")
                                .font(.geist(.subheadline))
                                .foregroundStyle(palette.fg)
                            Spacer()
                            Text("Edit")
                                .font(.geist(.subheadline))
                                .foregroundStyle(palette.accentText)
                            ScuttleIcon(.chevronRight, size: 14)
                                .foregroundStyle(palette.fgFaint)
                        }
                        .padding(.horizontal, 14)
                        .frame(minHeight: 46)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(RowButtonStyle())
                }

                if let thread = entry.thread {
                    ConversationDetails(store: store, thread: thread, machine: entry.machineName, envId: entry.envId)
                }

                if let error {
                    Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger)
                }

                BotSubmitButton(title: saving ? "Saving…" : "Save") {
                    await save()
                }
                .disabled(trimmed.isEmpty || !hasChanges)
            }
        }
        .disabled(saving)
        .interactiveDismissDisabled(saving)
        .sheet(isPresented: $editingGlobalContext) {
            NavigationStack {
                GlobalAgentContextView(store: store)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button {
                                editingGlobalContext = false
                            } label: {
                                ScuttleIcon(.x, size: 19)
                            }
                            .accessibilityLabel("Close")
                        }
                    }
            }
            .scuttleSheet(palette: palette, size: .full)
        }
    }

    private func save() async {
        guard !saving else { return }
        saving = true

        do {
            try await store.updateAgent(
                id: entry.bot.id,
                name: trimmed == entry.bot.name ? nil : trimmed,
                avatar: editedAvatar,
                useGlobalContext: useGlobalContextChanged ? useGlobalContext : nil,
                environmentId: entry.envId
            )
            dismiss()
        } catch {
            saving = false
            self.error = error.localizedDescription
        }
    }
}

struct ConversationDetails: View {
    let store: ScuttleStore
    let thread: ThreadItem
    let machine: String?
    let envId: String?

    @Environment(\.palette) private var palette

    private var modelName: String {
        let selection = thread.modelSelection
        let workspace = envId.flatMap { store.connections[$0]?.workspace }
        let choice = workspace?.modelChoices.first {
            $0.selection.providerId == selection.providerId && $0.selection.model == selection.model
        }
        return choice?.displayLabel(effort: selection.effort) ?? selection.displayName
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let machine, !machine.isEmpty {
                Label(machine, icon: .monitor)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            if !thread.projectName.isEmpty, thread.projectName != "No project" {
                Label(thread.projectName, icon: .folder)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            HStack(spacing: 10) {
                ProviderBrandMark(kind: thread.modelSelection.providerKind, size: 18)
                Text(modelName)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
        }
        .font(.geist(size: 16))
        .foregroundStyle(palette.fg)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(palette.panel, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(palette.edge, lineWidth: 1)
        }
    }
}
