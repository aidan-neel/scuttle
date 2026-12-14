import ScuttleCore
import SwiftUI

struct UnifiedThread: Identifiable {
    let envId: String?
    let machineName: String?
    let machineOnline: Bool
    let thread: ThreadItem

    var id: String { "\(envId ?? "local"):\(thread.id)" }
}

struct DrawerRow: View {
    let store: ScuttleStore
    let thread: ThreadItem
    let selected: Bool
    var machineName: String? = nil
    var machineOnline: Bool = true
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
        switch thread.status {
        case .needsInput: return ("Needs input", palette.warning)
        case .running: return ("Working", palette.accentText)
        case .error: return ("Failed", palette.danger)
        case .idle: return thread.unreadAt == nil ? ("", palette.fgFaint) : ("Done", palette.success)
        }
    }

    private var row: some View {
        let signal = status
        let isPinned = prefs.pinned(thread)
        let project = thread.projectName.trimmingCharacters(in: .whitespacesAndNewlines)
        return HStack(alignment: .top, spacing: 6) {
            Group {
                if signal.word == "Working" {
                    WorkingDot()
                } else if signal.word.isEmpty {
                    Circle().strokeBorder(palette.fgFaint, lineWidth: 1).frame(width: 6.5, height: 6.5)
                } else {
                    Circle().fill(signal.color).frame(width: 6.5, height: 6.5)
                }
            }
            .frame(width: 18, height: 22)
            VStack(alignment: .leading, spacing: 3.5) {
                Text(thread.worker?.title ?? prefs.title(thread))
                    .font(.system(size: 16, weight: selected ? .bold : .semibold))
                HStack(spacing: 6) {
                    if isPinned {
                        Image(systemName: "pin.fill")
                            .font(.system(size: 9.5))
                            .foregroundStyle(palette.fgFaint)
                    }
                    if prefs.archived(thread) { Image(systemName: "archivebox").accessibilityLabel("Archived") }
                    if !signal.word.isEmpty {
                        Text(signal.word).foregroundStyle(signal.color).fixedSize()
                    }
                    if thread.worker != nil {
                        Text(prefs.title(thread)).foregroundStyle(palette.fgSubtle)
                    } else if !project.isEmpty {
                        if !signal.word.isEmpty { Text("·").foregroundStyle(palette.fgFaint) }
                        Text(project).foregroundStyle(palette.fgSubtle).lineLimit(1)
                    }
                    if let machineName, !machineName.isEmpty {
                        MachineBadge(name: machineName, online: machineOnline)
                    }
                }
                .font(.system(size: 14)).foregroundStyle(palette.fgSubtle)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(Formatting.relativeTime(thread.updatedAt)).font(.system(size: 13).monospacedDigit()).foregroundStyle(palette.fgSubtle)
                .frame(width: 44, alignment: .trailing)
        }
        .lineLimit(1)
        .padding(.horizontal, 10).padding(.vertical, 12)
        .background(
            selected ? palette.raised : .clear,
            in: RoundedRectangle(cornerRadius: 8, style: .continuous)
        )
        .overlay(alignment: .bottom) { Hairline(leadingInset: 34) }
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

struct SheetActionStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FeedbackButton(configuration: configuration, scale: 0.98, row: true) {
            configuration.label
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.horizontal, 14)
                .contentShape(Rectangle())
        }
    }
}

struct UnifiedBot: Identifiable {
    let envId: String?
    let machineName: String?
    let machineOnline: Bool
    let bot: AgentItem
    let thread: ThreadItem?

    var id: String { "\(envId ?? "local"):\(bot.id)" }
}

struct BotListRow: View {
    let store: ScuttleStore
    let entry: UnifiedBot
    let open: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                BotIdenticonView(avatar: entry.bot.avatar ?? BotAvatar(), size: 36, mood: isWorking ? .working : .idle)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .center, spacing: 6) {
                        Text(entry.bot.name)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(palette.fg)
                            .lineLimit(1)
                        if let machine = entry.machineName, !machine.isEmpty {
                            MachineBadge(name: machine, online: entry.machineOnline)
                        }
                        Spacer(minLength: 4)
                        if let updated = entry.thread?.updatedAt ?? entry.bot.updatedAt {
                            Text(Formatting.relativeTime(updated))
                                .font(.system(size: 13).monospacedDigit())
                                .foregroundStyle(palette.fgSubtle)
                        }
                    }
                    HStack(spacing: 6) {
                        subtitle
                            .font(.system(size: 14))
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        if entry.thread?.status.isNeedsInput == true || entry.bot.needsAttention == true {
                            Circle().fill(palette.warning).frame(width: 8, height: 8)
                        } else if entry.thread?.unreadAt != nil {
                            Circle().fill(palette.accent).frame(width: 8, height: 8)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .overlay(alignment: .bottom) { Hairline(leadingInset: 64) }
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
        .disabled(entry.bot.threadId == nil)
    }

    private var isWorking: Bool {
        entry.bot.status == "working" || (entry.bot.activeDelegationCount ?? 0) > 0 || entry.thread?.status.isRunning == true
            || (entry.bot.threadId.flatMap { store.liveActivity(for: $0, in: entry.envId)?.isActive } ?? false)
    }

    @ViewBuilder private var subtitle: some View {
        if entry.thread?.status.isNeedsInput == true || entry.bot.needsAttention == true {
            HStack(spacing: 4) {
                Image(systemName: "questionmark.circle").font(.caption)
                Text("Needs you")
            }
            .foregroundStyle(palette.warning)
        } else if isWorking {
            let workers = entry.bot.activeDelegationCount ?? 0
            HStack(spacing: 5) {
                WorkingDot()
                Text(workers > 0 ? "Working · \(workers) \(workers == 1 ? "worker" : "workers")" : "Working")
            }
            .foregroundStyle(palette.accentText)
        } else if let phrase = entry.bot.threadId.flatMap({ store.liveActivity(for: $0, in: entry.envId)?.activity.phrase }), !phrase.isEmpty {
            Text(phrase).foregroundStyle(palette.fgSubtle)
        } else if let summary = entry.bot.lastSummary, !summary.isEmpty {
            Text(summary).foregroundStyle(palette.fgSubtle)
        } else if let purpose = entry.bot.purpose, !purpose.isEmpty {
            Text(purpose).foregroundStyle(palette.fgSubtle)
        } else if let role = entry.bot.role, !role.isEmpty {
            Text(role).foregroundStyle(palette.fgSubtle)
        } else if let project = entry.bot.projectName, !project.isEmpty {
            Text(project).foregroundStyle(palette.fgSubtle)
        } else {
            Text(entry.thread?.title ?? "Ready").foregroundStyle(palette.fgSubtle)
        }
    }
}

struct MachineBadge: View {
    let name: String
    let online: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 4.5) {
            Circle()
                .fill(online ? palette.success : palette.fgFaint)
                .frame(width: 5.5, height: 5.5)
            Text(name)
                .font(.system(size: 12.5))
                .foregroundStyle(palette.fgSubtle)
                .lineLimit(1)
        }
        .accessibilityElement(children: .combine)
    }
}
