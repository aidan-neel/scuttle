import ScuttleCore
import SwiftUI

private enum SearchScope: String, CaseIterable, Identifiable {
    case all = "All"
    case needsYou = "Needs you"
    case working = "Working"
    case archived = "Archived"

    var id: String { rawValue }
}

struct DrawerView: View {
    let store: ScuttleStore
    let selected: String?
    let navigate: (String?, ShellRoute) -> Void
    let present: (ShellSheet) -> Void
    let onArchiveActive: (() -> Void)?

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var query = ""
    @State private var scope: SearchScope = .all
    @FocusState private var searchFocused: Bool

    var body: some View {
        ScuttleScroll {
            if snapshot {
                VStack(alignment: .leading, spacing: 0) { homeContent }
                    .padding(.bottom, 20)
            } else {
                LazyVStack(alignment: .leading, spacing: 0) { homeContent }
                    .padding(.bottom, 20)
            }
        }
        #if os(iOS)
        .scrollDismissesKeyboard(.interactively)
        #endif
        .refreshable { await store.refreshAccountAndWorkspaces() }
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .safeAreaInset(edge: .bottom, spacing: 0) { bottomSearchDock }
        .background(palette.sidebar.ignoresSafeArea())
        .foregroundStyle(palette.fg)
        .buttonStyle(.plain)
    }

    @ViewBuilder private var homeContent: some View {
        if store.environments.isEmpty {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("No environment connected")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(palette.fg)
                    Text("Pair a machine or add a server URL to sync bots, projects, and providers.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(palette.fgSubtle)
                }
                Spacer(minLength: 6)
                Button("Set up") { present(.environments) }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(palette.onPrimary)
                    .padding(.horizontal, 12)
                    .frame(height: 32)
                    .scuttlePrimaryButton(in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .buttonStyle(LiquidGlassPressStyle())
            }
            .padding(12)
            .scuttleRaisedCard(cornerRadius: 12)
            .padding(.horizontal, 16)
            .padding(.top, 8)
        } else if let error = store.activeConnection?.lastError {
            HStack(spacing: 10) {
                Text(error)
                    .font(.footnote)
                    .foregroundStyle(palette.danger)
                    .lineLimit(2)
                Spacer(minLength: 6)
                Button("Environments") { present(.environments) }
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(palette.fg)
                    .padding(.horizontal, 10)
                    .frame(height: 28)
                    .scuttleRaisedButton(in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    .buttonStyle(LiquidGlassPressStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 6)
        }

        if !isFiltering || !matchingBots.isEmpty {
            botsSection
        }

        threadsSection
    }

    private var topBar: some View {
        let account = AccountSummary(auth: store.auth)
        return HStack(spacing: 10) {
            Button { present(.settings) } label: {
                ZStack {
                    if case .directOnly = store.auth {
                        Image(systemName: "gearshape")
                            .font(.system(size: 17, weight: .medium))
                    } else {
                        Circle().fill(palette.accent)
                            .frame(width: 26, height: 26)
                        Text(String(account.name.prefix(1)).uppercased())
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(palette.onPrimary)
                    }
                }
                .frame(width: 38, height: 38)
                .liquidGlass(in: Circle())
                .contentShape(Rectangle().inset(by: -4))
            }
            .buttonStyle(LiquidGlassPressStyle())
            .accessibilityLabel("Settings")

            Spacer(minLength: 0)

            Button(action: newThread) {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 17, weight: .medium))
                    .frame(width: 38, height: 38)
                    .liquidGlass(in: Circle())
                    .contentShape(Rectangle().inset(by: -4))
            }
            .buttonStyle(LiquidGlassPressStyle())
            .accessibilityLabel("New thread")
            .contextMenu {
                Button("New thread", systemImage: "square.and.pencil", action: newThread)
                Button("New bot", systemImage: "sparkles") { present(.createBot) }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background(palette.sidebar.opacity(0.94))
    }

    private func newThread() {
        navigate(store.activeEnvironmentId, .draft(UUID()))
    }

    private var botsSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Bots")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                Spacer()
                Button {
                    present(.createBot)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus").font(.system(size: 11.5, weight: .semibold))
                        Text("New bot").font(.system(size: 13, weight: .medium))
                    }
                    .foregroundStyle(palette.fg)
                    .padding(.horizontal, 10)
                    .frame(height: 30)
                    .scuttleRaisedButton(in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .contentShape(Rectangle().inset(by: -4))
                }
                .buttonStyle(LiquidGlassPressStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 6)

            if matchingBots.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 10) {
                        BotIdenticonView(avatar: BotAvatar(shape: "cloud", color: "teal"), size: 32, mood: .idle)
                            .opacity(0.85)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("You have no bots")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(palette.fg)
                            Text("Create a bot to work on a project and keep its own memory.")
                                .font(.system(size: 13))
                                .foregroundStyle(palette.fgSubtle)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Button {
                        present(.createBot)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "plus").font(.system(size: 12, weight: .bold))
                            Text("New bot").font(.system(size: 14, weight: .semibold))
                        }
                        .foregroundStyle(palette.onPrimary)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .scuttlePrimaryButton(in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    }
                    .buttonStyle(LiquidGlassPressStyle(scale: 0.97))
                }
                .padding(14)
                .scuttleRaisedCard(cornerRadius: 12)
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 8)
            } else {
                ForEach(matchingBots) { entry in
                    BotListRow(store: store, entry: entry) {
                        if let id = entry.bot.threadId { navigate(entry.envId, .thread(id)) }
                    }
                }
            }
        }
        .padding(.top, 2)
    }

    private var threadsSection: some View {
        let items = flatThreads
        return VStack(alignment: .leading, spacing: 0) {
            if isFiltering && items.isEmpty && matchingBots.isEmpty {
                VStack(spacing: 8) {
                    Text(query.isEmpty ? "No matching conversations" : "No matches for “\(query)”")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(palette.fgMuted)

                    Button("Clear search") {
                        query = ""
                        scope = .all
                        searchFocused = false
                    }
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(palette.accentText)
                    .buttonStyle(PressableStyle())
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 40)
            } else if !isFiltering || !items.isEmpty {
                HStack(spacing: 6) {
                    Text("Threads")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(palette.fgMuted)
                    Spacer()
                    if !items.isEmpty {
                        Text("\(items.count)")
                            .font(.system(size: 13).monospacedDigit())
                            .foregroundStyle(palette.fgSubtle)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .padding(.bottom, 6)

                if items.isEmpty {
                    Button(action: newThread) {
                        Label("New thread", systemImage: "square.and.pencil")
                            .font(.system(size: 15.5, weight: .medium))
                            .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
                            .padding(.horizontal, 10)
                    }
                    .buttonStyle(RowButtonStyle())
                    .padding(.horizontal, 8)
                }

                ForEach(items) { entry in
                    DrawerRow(
                        store: store,
                        thread: entry.thread,
                        selected: entry.thread.id == selected,
                        machineName: entry.machineName,
                        machineOnline: entry.machineOnline,
                        present: present,
                        onArchiveActive: onArchiveActive
                    ) {
                        navigate(entry.envId, .thread(entry.thread.id))
                    }
                    .padding(.horizontal, 8)
                }
            }
        }
    }

    private var bottomSearchDock: some View {
        VStack(spacing: 8) {
            if searchFocused || isFiltering {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(SearchScope.allCases) { item in
                            let active = scope == item
                            Button {
                                scope = item
                            } label: {
                                Text(item.rawValue)
                                    .font(.system(size: 12, weight: active ? .semibold : .medium))
                                    .foregroundStyle(active ? palette.onPrimary : palette.fgMuted)
                                    .padding(.horizontal, 10)
                                    .frame(height: 26)
                                    .background(
                                        active ? palette.primaryFill : palette.panel,
                                        in: Capsule()
                                    )
                                    .overlay {
                                        if !active {
                                            Capsule().strokeBorder(palette.edge, lineWidth: 0.75)
                                        }
                                    }
                            }
                        }
                        .buttonStyle(PressableStyle())
                    }
                    .padding(.horizontal, 14)
                }
            }

            ScuttleGlassGroup(spacing: 10) {
                HStack(spacing: 10) {
                    Menu {
                        Button("New bot", systemImage: "sparkles") { present(.createBot) }
                        Divider()
                        Button("Usage & Limits", systemImage: "chart.xyaxis.line") { present(.usage) }
                        Button("Providers", systemImage: "cpu") { present(.providers) }
                        Button("Environments", systemImage: "desktopcomputer") { present(.environments) }
                        Divider()
                        Button("Settings", systemImage: "gearshape") { present(.settings) }
                    } label: {
                        Image(systemName: "square.grid.2x2")
                            .font(.system(size: 16.5, weight: .medium))
                            .foregroundStyle(palette.fg)
                            .frame(width: 44, height: 44)
                            .liquidGlass(in: Circle())
                    }
                    .accessibilityLabel("Workspace menu")

                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(palette.fgSubtle)
                        if snapshot {
                            Text("Search")
                                .font(.system(size: 15.5))
                                .foregroundStyle(palette.fgSubtle)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            TextField(
                                "Search",
                                text: $query,
                                prompt: Text("Search").foregroundStyle(palette.fgSubtle)
                            )
                            .font(.system(size: 15.5))
                            .textFieldStyle(.plain)
                            .autocorrectionDisabled()
                            .focused($searchFocused)
                        }
                        if !query.isEmpty {
                            Button {
                                query = ""
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.system(size: 15.5))
                                    .foregroundStyle(palette.fgSubtle)
                            }
                            .buttonStyle(PressableStyle())
                            .accessibilityLabel("Clear search")
                        }
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 44)
                    .liquidGlass(in: Capsule(), interactive: false)
                }
            }
            .padding(.horizontal, 14)
        }
        .padding(.top, 8)
        .padding(.bottom, snapshot ? 10 : 12)
    }

    private var isFiltering: Bool {
        !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || scope != .all
    }

    private var connectedWorkspaces: [(envId: String?, name: String?, online: Bool, workspace: WorkspaceSnapshot)] {
        if store.environments.isEmpty {
            return [(store.activeEnvironmentId, nil, true, store.activeWorkspace)]
        }
        var items: [(String?, String?, Bool, WorkspaceSnapshot)] = []
        for env in store.environments {
            if let ws = store.connections[env.id]?.workspace {
                items.append((env.id, prefs.name(env), env.isOnline, ws))
            }
        }
        if items.isEmpty {
            let activeName = store.activeEnvironment.map(prefs.name)
            return [(store.activeEnvironmentId, activeName, store.activeEnvironment?.isOnline == true, store.activeWorkspace)]
        }
        return items
    }

    private var matchingBots: [UnifiedBot] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        var byBotId: [String: UnifiedBot] = [:]
        for source in connectedWorkspaces {
            let threadsById = Dictionary(uniqueKeysWithValues: source.workspace.threads.map { ($0.id, $0) })
            for bot in source.workspace.agents {
                let thread = bot.threadId.flatMap { threadsById[$0] }
                let archived = thread.map { prefs.archived($0) } ?? false
                if scope == .archived {
                    guard archived else { continue }
                } else if archived {
                    continue
                }
                if scope == .needsYou && thread?.status.isNeedsInput != true && bot.needsAttention != true { continue }
                if scope == .working {
                    let busy = bot.status == "working" || (bot.activeDelegationCount ?? 0) > 0 || thread?.status.isRunning == true
                    if !busy { continue }
                }
                if !trimmed.isEmpty {
                    let hit = bot.name.localizedCaseInsensitiveContains(trimmed)
                        || (bot.role?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (bot.purpose?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (bot.projectName?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (source.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (thread.map { prefs.title($0).localizedCaseInsensitiveContains(trimmed) } ?? false)
                    if !hit { continue }
                }
                let entry = UnifiedBot(
                    envId: source.envId,
                    machineName: bot.environment?.name ?? source.name,
                    machineOnline: source.online,
                    bot: bot,
                    thread: thread
                )
                if let existing = byBotId[bot.id] {
                    let entryStamp = entry.thread?.updatedAt ?? entry.bot.updatedAt ?? ""
                    let existingStamp = existing.thread?.updatedAt ?? existing.bot.updatedAt ?? ""
                    if (entry.machineOnline && !existing.machineOnline) || entryStamp > existingStamp {
                        byBotId[bot.id] = entry
                    }
                } else {
                    byBotId[bot.id] = entry
                }
            }
        }
        return byBotId.values.sorted { lhs, rhs in
            if (lhs.bot.pinned == true) != (rhs.bot.pinned == true) { return lhs.bot.pinned == true }
            return (lhs.thread?.updatedAt ?? lhs.bot.updatedAt ?? "") > (rhs.thread?.updatedAt ?? rhs.bot.updatedAt ?? "")
        }
    }

    private var flatThreads: [UnifiedThread] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let allBotThreadIds = Set(connectedWorkspaces.flatMap { $0.workspace.agents.compactMap(\.threadId) })
        var byThreadId: [String: UnifiedThread] = [:]

        for source in connectedWorkspaces {
            for thread in source.workspace.threads {
                if allBotThreadIds.contains(thread.id) { continue }
                let archived = prefs.archived(thread)
                if scope == .archived {
                    guard archived else { continue }
                } else if trimmed.isEmpty && archived {
                    continue
                }
                if scope == .needsYou && !thread.status.isNeedsInput { continue }
                if scope == .working && !thread.status.isRunning { continue }
                if !trimmed.isEmpty {
                    let title = prefs.title(thread)
                    let hit = title.localizedCaseInsensitiveContains(trimmed)
                        || thread.projectName.localizedCaseInsensitiveContains(trimmed)
                        || (source.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
                    if !hit { continue }
                }
                let entry = UnifiedThread(
                    envId: source.envId,
                    machineName: thread.environment?.name ?? source.name,
                    machineOnline: source.online,
                    thread: thread
                )
                if let existing = byThreadId[thread.id] {
                    if (entry.machineOnline && !existing.machineOnline) || entry.thread.updatedAt > existing.thread.updatedAt {
                        byThreadId[thread.id] = entry
                    }
                } else {
                    byThreadId[thread.id] = entry
                }
            }
        }

        let pinned = byThreadId.values.filter { !prefs.archived($0.thread) && prefs.pinned($0.thread) }
            .sorted { $0.thread.updatedAt > $1.thread.updatedAt }
        let others = byThreadId.values.filter { prefs.archived($0.thread) || !prefs.pinned($0.thread) }
            .sorted { $0.thread.updatedAt > $1.thread.updatedAt }
        return pinned + others
    }
}
