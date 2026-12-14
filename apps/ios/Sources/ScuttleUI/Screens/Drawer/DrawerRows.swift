import ScuttleCore
import SwiftUI

struct DrawerRow: View {
    let store: ScuttleStore
    let thread: ThreadItem
    let selected: Bool
    let present: (ShellSheet) -> Void
    let onArchiveActive: (() -> Void)?
    let open: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var renaming = false
    @State private var name = ""

    var body: some View {
        SwipeRow {
            Button(action: open) { row }
                .buttonStyle(RowButtonStyle())
                .accessibilityAddTraits(selected ? .isSelected : [])
                .contextMenu {
                    Button("Rename", systemImage: "pencil") {
                        name = prefs.title(thread)
                        renaming = true
                    }
                    Button("Move to environment", systemImage: "arrow.left.arrow.right") { present(.move(thread)) }
                    actions
                }
        } actions: {
            actions
        }
        .alert("Rename thread", isPresented: $renaming) {
            TextField("Title", text: $name)
            Button("Save") { prefs.rename(thread, to: name, store: store) }
            .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("Cancel", role: .cancel) {}
        }
    }

    @ViewBuilder private var actions: some View {
        let pinned = prefs.pinned(thread)
        let archived = prefs.archived(thread)
        Button {
            prefs["pin.\(thread.id)"] = String(!pinned)
        } label: {
            Label(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin").frame(width: 66, height: 44)
        }
        Button {
            prefs["archive.\(thread.id)"] = String(!archived)
            if selected && !archived { onArchiveActive?() }
        } label: {
            Label(archived ? "Unarchive" : "Archive", systemImage: "archivebox").frame(width: 66, height: 44)
        }
    }

    private var status: (word: String, color: Color) {
        let approvals = store.threadDetails[thread.id]?.detail?.turns.last?.approvals ?? []
        if approvals.contains(where: \.isPending) { return ("Needs input", palette.warning) }
        switch thread.status {
        case .needsInput: return ("Needs input", palette.warning)
        case .running: return ("Working", palette.accentText)
        case .error: return ("Failed", palette.danger)
        case .idle: return thread.unreadAt == nil ? ("", palette.fgFaint) : ("Done", palette.success)
        }
    }

    private var row: some View {
        let signal = status
        return HStack(alignment: .top, spacing: 6) {
            Group {
                if signal.word == "Working" {
                    WorkingDot()
                } else if signal.word.isEmpty {
                    Circle().strokeBorder(palette.fgFaint, lineWidth: 1).frame(width: 7, height: 7)
                } else {
                    Circle().fill(signal.color).frame(width: 7, height: 7)
                }
            }
            .frame(width: 18, height: 20)
            VStack(alignment: .leading, spacing: 2) {
                Text(prefs.title(thread)).font(.subheadline.weight(selected ? .semibold : .medium))
                HStack(spacing: 4) {
                    if prefs.archived(thread) { Image(systemName: "archivebox").accessibilityLabel("Archived") }
                    if !signal.word.isEmpty {
                        Text(signal.word).foregroundStyle(signal.color).fixedSize()
                        Text("·")
                    }
                    Text(thread.branch).monospaced().truncationMode(.middle)
                }
                .font(.caption).foregroundStyle(palette.fgSubtle)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(Formatting.relativeTime(thread.updatedAt)).font(.caption.monospacedDigit()).foregroundStyle(palette.fgSubtle)
                .frame(width: 44, alignment: .trailing)
        }
        .lineLimit(1)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(
            selected ? palette.edgeInk.opacity(0.07) : .clear,
            in: RoundedRectangle(cornerRadius: 12, style: .continuous)
        )
        .background(palette.sidebar)
        .accessibilityElement(children: .combine)
    }
}

private extension WorkspacePreferences {
    func rename(_ thread: ThreadItem, to name: String, store: ScuttleStore) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let key = "title.\(thread.id)"
        guard trimmed.utf16.count <= 72 else {
            renameError = "Use a title of 72 characters or fewer."
            return
        }
        let previous = self[key]
        self[key] = trimmed

        Task {
            do {
                _ = try await store.renameThread(threadId: thread.id, title: trimmed)
                if self[key] == trimmed { self[key] = "" }
            } catch {
                guard self[key] == trimmed else { return }
                self[key] = previous
                renameError = error.localizedDescription
                Haptics.warning(enabled: store.preferences.hapticsEnabled)
            }
        }
    }
}

struct ThreadActionsSheet: View {
    let store: ScuttleStore
    let thread: ThreadItem
    let close: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var moving = false
    @State private var name = ""
    @State private var renaming = false

    var body: some View {
        SheetScaffold(title: prefs.title(thread)) {
            GroupedSection {
                Button("Rename", systemImage: "pencil") {
                    name = prefs.title(thread)
                    renaming = true
                }
                Button("Move to environment", systemImage: "arrow.left.arrow.right") { moving = true }
                Button("Copy branch", systemImage: "doc.on.doc") {
                    Clipboard.copy(thread.branch)
                    close()
                }
                Button("Reload thread", systemImage: "arrow.clockwise") {
                    Task { await store.openThread(thread.id) }
                    close()
                }
                Button(prefs.archived(thread) ? "Unarchive" : "Archive", systemImage: "archivebox") {
                    prefs["archive.\(thread.id)"] = String(!prefs.archived(thread))
                    close()
                }
            }
            .buttonStyle(SheetActionStyle())
            .foregroundStyle(palette.fg)
        }
        .alert("Rename thread", isPresented: $renaming) {
            TextField("Title", text: $name)
            Button("Save") {
                prefs.rename(thread, to: name, store: store)
                close()
            }
            .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("Cancel", role: .cancel) {}
        }
        .sheet(isPresented: $moving) {
            MoveEnvironmentSheet(
                store: store, thread: thread,
                agent: store.activeWorkspace.agents.first { $0.threadId == thread.id }
            )
            .scuttleSheet(palette: palette)
        }
    }
}

struct SheetActionStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
            .padding(.horizontal, 14).contentShape(Rectangle()).opacity(configuration.isPressed ? 0.6 : 1)
    }
}
