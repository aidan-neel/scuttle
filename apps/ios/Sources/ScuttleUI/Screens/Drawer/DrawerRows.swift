import ScuttleCore
import SwiftUI

struct UnifiedThread: Identifiable {
    let envId: String?
    let machineName: String?
    let machineOnline: Bool
    let thread: ThreadItem

    var id: String { "\(envId ?? "local"):\(thread.id)" }
}

private extension View {
    func drawerMenuShape() -> some View {
        contentShape(Rectangle())
            #if os(iOS)
            .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 14, style: .continuous))
            #endif
    }
}

struct DrawerRow: View {
    let store: ScuttleStore
    let entry: UnifiedThread
    let selected: Bool
    let showsMachine: Bool
    let present: (ShellSheet) -> Void
    let onArchiveActive: (() -> Void)?
    let requestDelete: () -> Void
    let open: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var renaming = false
    @State private var name = ""

    var body: some View {
        Button(action: open) { row }
            .buttonStyle(RowButtonStyle(navigates: true))
            .accessibilityAddTraits(selected ? .isSelected : [])
            .drawerMenuShape()
            .contextMenu {
                Button("Profile", icon: .user) { present(.threadProfile(entry)) }
                Button("Rename", icon: .pencil) {
                    name = prefs.title(thread)
                    renaming = true
                }
                Button("Move to environment", icon: .arrowLeftRight) { present(.move(thread)) }
                Button(pinned ? "Unpin" : "Pin", icon: pinned ? .pinSolid : .pin, action: togglePin)
                Button(archived ? "Unarchive" : "Archive", icon: .archive, action: toggleArchive)
                Button(role: .destructive, action: requestDelete) { Label("Delete", icon: .trash) }
            }
            .padding(.horizontal, 12)
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button("Delete", systemImage: "trash", action: requestDelete)
                    .tint(.red)
                Button(archived ? "Unarchive" : "Archive", systemImage: "archivebox", action: toggleArchive)
                    .tint(.gray)
            }
            .swipeActions(edge: .leading) {
                Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin", action: togglePin)
                    .tint(palette.accent)
            }
            .alert("Rename thread", isPresented: $renaming) {
                TextField("Title", text: $name).autocorrectionDisabled()
                Button("Save") { prefs.rename(thread, to: name, store: store, environmentId: entry.envId) }
                .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Cancel", role: .cancel) {}
            }
    }

    private var thread: ThreadItem { entry.thread }
    private var pinned: Bool { prefs.pinned(thread) }
    private var archived: Bool { prefs.archived(thread) }

    private func togglePin() {
        prefs["pin.\(thread.id)"] = String(!pinned)
    }

    private func toggleArchive() {
        let archiving = !archived
        prefs["archive.\(thread.id)"] = String(archiving)
        if selected && archiving { onArchiveActive?() }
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
        return HStack(spacing: 10) {
            if prefs.archived(thread) {
                ScuttleIcon(.archive, size: 17)
                    .foregroundStyle(palette.fgSubtle)
                    .accessibilityLabel("Archived")
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(thread.worker?.title ?? prefs.title(thread))
                    .font(.geist(size: 17, weight: selected ? .medium : .regular))
                    .foregroundStyle(palette.fg)
                HStack(spacing: 8) {
                    if !thread.projectName.isEmpty, thread.projectName != "No project" {
                        Text(thread.projectName).font(.geist(size: 13)).foregroundStyle(palette.fgSubtle)
                    }
                    if showsMachine, let machineName = entry.machineName, !machineName.isEmpty {
                        MachineBadge(name: machineName, online: entry.machineOnline)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 7)
            if signal.word == "Working" {
                WorkingDot()
            } else if !signal.word.isEmpty {
                Circle().fill(signal.color).frame(width: 7, height: 7)
            }
        }
        .lineLimit(1)
        .padding(.horizontal, 12)
        .frame(minHeight: 48)
        .background(
            selected ? palette.raised : .clear,
            in: RoundedRectangle(cornerRadius: 12, style: .continuous)
        )
        .accessibilityElement(children: .combine)
        .accessibilityValue(signal.word)
    }
}

private extension WorkspacePreferences {
    func rename(_ thread: ThreadItem, to name: String, store: ScuttleStore, environmentId: String? = nil) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let key = "title.\(thread.id)"
        guard trimmed.utf16.count <= 72 else {
            renameError = "Use a title of 72 characters or fewer."
            return
        }
        let optimistic = environmentId == nil || environmentId == store.activeEnvironmentId
        let previous = self[key]
        if optimistic { self[key] = trimmed }

        Task {
            do {
                _ = try await store.renameThread(threadId: thread.id, title: trimmed, environmentId: environmentId)
                if optimistic && self[key] == trimmed { self[key] = "" }
            } catch {
                if optimistic {
                    guard self[key] == trimmed else { return }
                    self[key] = previous
                }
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
    @State private var showingActivity = false
    @State private var name = ""
    @State private var renaming = false
    @State private var profile: UnifiedBot?

    private var bot: AgentItem? {
        store.activeWorkspace.agents.first { $0.threadId == thread.id }
    }

    private var agentName: String? { bot?.name ?? thread.worker?.title }

    private var activity: [ThreadTurn] {
        (store.threadDetails[thread.id]?.detail?.turns ?? []).filter {
            !$0.activities.isEmpty || !$0.thinkingText.isEmpty || $0.durationMs != nil
        }
    }

    var body: some View {
        SheetScaffold(title: agentName ?? prefs.title(thread)) {
            GroupedSection {
                if agentName != nil {
                    Button("Usage", icon: .chartLine) { showingActivity = true }
                } else if !activity.isEmpty {
                    Button("Activity", icon: .chartLine) { showingActivity = true }
                }
                if let bot {
                    Button("Profile", icon: .user) {
                        profile = UnifiedBot(
                            envId: store.activeEnvironmentId, machineName: store.activeEnvironment.map(prefs.name),
                            machineOnline: store.activeEnvironment?.isOnline == true, bot: bot, thread: thread
                        )
                    }
                } else {
                    Button("Rename", icon: .pencil) {
                        name = prefs.title(thread)
                        renaming = true
                    }
                }
                Button("Move to environment", icon: .arrowLeftRight) { moving = true }
                Button("Reload thread", icon: .refresh) {
                    Task { await store.openThread(thread.id) }
                    close()
                }
                Button(prefs.archived(thread) ? "Unarchive" : "Archive", icon: .archive) {
                    prefs["archive.\(thread.id)"] = String(!prefs.archived(thread))
                    close()
                }
            }
            .buttonStyle(SheetActionStyle())
            .foregroundStyle(palette.fg)
        }
        .alert("Rename thread", isPresented: $renaming) {
            TextField("Title", text: $name).autocorrectionDisabled()
            Button("Save") {
                prefs.rename(thread, to: name, store: store)
                close()
            }
            .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("Cancel", role: .cancel) {}
        }
        .sheet(item: $profile) { entry in
            BotProfileSheet(store: store, entry: entry)
                .scuttleSheet(palette: palette)
        }
        .sheet(isPresented: $showingActivity) {
            if let agentName {
                let turns = store.threadDetails[thread.id]?.detail?.turns ?? []
                ConversationUsageView(name: agentName, report: ConversationUsage(turns: turns))
                    .scuttleSheet(palette: palette, size: .full)
            } else {
                SheetScaffold(title: "Activity") {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(activity.reversed()) { turn in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(turn.userMessage).font(.geist(.subheadline)).lineLimit(2)
                                WorkProgressView(
                                    turn: turn, thinkingText: turn.thinkingText, running: turn.status == "running",
                                    bot: false, replied: true, history: true)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .foregroundStyle(palette.fg)
                }
                .scuttleSheet(palette: palette)
            }
        }
        .sheet(isPresented: $moving) {
            MoveEnvironmentSheet(
                store: store, thread: thread,
                agent: store.activeWorkspace.agents.first { $0.threadId == thread.id }
            )
            .scuttleSheet(palette: palette, size: .fitted)
        }
    }
}

struct SheetActionStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FeedbackButton(configuration: configuration, scale: 0.98, row: true) {
            configuration.label
                .font(.geist(size: 17))
                .frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
                .padding(.horizontal, 16)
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

    var needsInput: Bool { thread?.status.isNeedsInput == true }

    var id: String { "\(envId ?? "local"):\(bot.id)" }
}

struct BotListRow: View {
    let store: ScuttleStore
    let entry: UnifiedBot
    let showsMachine: Bool
    let selected: Bool
    let profile: () -> Void
    let onDelete: () -> Void
    let open: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: entry.bot.threadId == nil ? profile : open) {
            HStack(spacing: 12) {
                BotIdenticonView(avatar: entry.bot.avatar ?? BotAvatar(), size: 30, mood: isWorking ? .working : .idle)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(entry.bot.name)
                            .font(.geist(size: 17, weight: selected ? .medium : .regular))
                            .foregroundStyle(palette.fg)
                        if showsMachine, let machine = entry.machineName, !machine.isEmpty {
                            MachineBadge(name: machine, online: entry.machineOnline)
                        }
                    }
                    subtitle
                        .font(.geist(size: 14))
                }
                .lineLimit(1)
                Spacer(minLength: 6)
                if entry.needsInput {
                    Circle().fill(palette.warning).frame(width: 7, height: 7)
                } else if entry.thread?.unreadAt != nil {
                    Circle().fill(palette.accent).frame(width: 7, height: 7)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
            .background(selected ? palette.raised : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(RowButtonStyle(navigates: true))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .drawerMenuShape()
        .modifier(BotActions(store: store, entry: entry, profile: profile, onDelete: onDelete))
        .padding(.horizontal, 12)
    }

    private var isWorking: Bool {
        entry.bot.status == "working" || (entry.bot.activeDelegationCount ?? 0) > 0 || entry.thread?.status.isRunning == true
            || (entry.bot.threadId.flatMap { store.liveActivity(for: $0, in: entry.envId)?.isActive } ?? false)
    }

    @ViewBuilder private var subtitle: some View {
        if entry.needsInput {
            HStack(spacing: 4) {
                ScuttleIcon(.questionCircle, size: 16)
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
        } else if let summary = entry.bot.lastSummary, !summary.isEmpty {
            Text(InlineMarkdown.botPreview(summary, palette: palette)).foregroundStyle(palette.fgSubtle)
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
                .font(.geist(size: 12.5))
                .foregroundStyle(palette.fgSubtle)
                .lineLimit(1)
        }
        .accessibilityElement(children: .combine)
    }
}
