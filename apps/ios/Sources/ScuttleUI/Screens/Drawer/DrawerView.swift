import ScuttleCore
import SwiftUI

private enum SearchScope: String, CaseIterable, Identifiable {
    case all = "All"
    case needsYou = "Needs you"
    case working = "Working"
    case archived = "Archived"

    var id: String { rawValue }
}

private struct UnifiedThread: Identifiable {
    let envId: String?
    let machineName: String?
    let machineOnline: Bool
    let thread: ThreadItem

    var id: String { "\(envId ?? "local"):\(thread.id)" }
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
        .refreshable { await store.refreshActiveWorkspace() }
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .safeAreaInset(edge: .bottom, spacing: 0) { bottomSearchDock }
        .background(palette.sidebar.ignoresSafeArea())
        .foregroundStyle(palette.fg)
        .buttonStyle(.plain)
    }

    @ViewBuilder private var homeContent: some View {
        if let error = store.activeConnection?.lastError {
            Text(error)
                .font(.footnote)
                .foregroundStyle(palette.danger)
                .padding(.horizontal, 18)
                .padding(.bottom, 8)
        }

        if !matchingBots.isEmpty {
            botsSection
        }

        threadsSection
    }

    private var topBar: some View {
        let account = AccountSummary(auth: store.auth)
        return HStack(spacing: 10) {
            Button { present(.settings) } label: {
                ZStack {
                    Circle().fill(palette.usageProviderColor("claude"))
                        .frame(width: 28, height: 28)
                    Text(String(account.name.prefix(1)).lowercased())
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                }
                .frame(width: 40, height: 40)
                .liquidGlass(in: Circle())
                .frame(width: 44, height: 44)
            }
            .buttonStyle(LiquidGlassPressStyle())
            .accessibilityLabel("Settings")

            Spacer(minLength: 0)

            Menu {
                Button("New thread", systemImage: "square.and.pencil") {
                    Haptics.selection(enabled: store.preferences.hapticsEnabled)
                    navigate(store.activeEnvironmentId, .draft(UUID()))
                }
                Button("New bot", systemImage: "sparkles") {
                    Haptics.selection(enabled: store.preferences.hapticsEnabled)
                    present(.createBot)
                }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 18, weight: .medium))
                    .frame(width: 40, height: 40)
                    .liquidGlass(in: Circle())
                    .frame(width: 44, height: 44)
            } primaryAction: {
                Haptics.selection(enabled: store.preferences.hapticsEnabled)
                navigate(store.activeEnvironmentId, .draft(UUID()))
            }
            .buttonStyle(LiquidGlassPressStyle())
            .accessibilityLabel("New thread or bot")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(palette.sidebar.opacity(0.92))
    }

    private var botsSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Bots")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                Spacer()
                Button {
                    Haptics.selection(enabled: store.preferences.hapticsEnabled)
                    present(.createBot)
                } label: {
                    HStack(spacing: 3) {
                        Image(systemName: "plus").font(.system(size: 11, weight: .semibold))
                        Text("New bot").font(.caption.weight(.medium))
                    }
                    .foregroundStyle(palette.accentText)
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(LiquidGlassPressStyle())
            }
            .padding(.horizontal, 18)
            .padding(.top, 10)
            .padding(.bottom, 4)

            ForEach(matchingBots) { entry in
                BotListRow(store: store, entry: entry) {
                    if let id = entry.bot.threadId { navigate(entry.envId, .thread(id)) }
                }
            }
        }
        .padding(.top, 2)
    }

    private var threadsSection: some View {
        let groups = threadGroups
        return VStack(alignment: .leading, spacing: 0) {
            if groups.isEmpty && matchingBots.isEmpty {
                VStack(spacing: 8) {
                    Text(isFiltering ? "No matches for “\(query)”" : "No threads yet")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(palette.fgMuted)
                    if isFiltering {
                        Button("Clear search") {
                            query = ""
                            scope = .all
                        }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(palette.accentText)
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 40)
            } else {
                ForEach(groups) { group in
                    HStack(spacing: 6) {
                        Image(systemName: group.id == "pinned" ? "pin" : "folder")
                            .font(.caption)
                            .foregroundStyle(palette.fgFaint)
                        Text(group.name)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(palette.fgMuted)
                        Spacer()
                        Text("\(group.items.count)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(palette.fgFaint)
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 16)
                    .padding(.bottom, 6)

                    ForEach(group.items) { entry in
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
                        .padding(.horizontal, 10)
                    }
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
                                    .font(.system(size: 12.5, weight: active ? .semibold : .medium))
                                    .foregroundStyle(active ? palette.onPrimary : palette.fgMuted)
                                    .padding(.horizontal, 11)
                                    .frame(height: 28)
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
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(palette.fg)
                            .frame(width: 44, height: 44)
                            .liquidGlass(in: Circle())
                    }
                    .buttonStyle(LiquidGlassPressStyle())
                    .accessibilityLabel("Workspace menu")

                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(palette.fgSubtle)
                        if snapshot {
                            Text("Search")
                                .font(.system(size: 15))
                                .foregroundStyle(palette.fgSubtle)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        } else {
                            TextField(
                                "Search",
                                text: $query,
                                prompt: Text("Search").foregroundStyle(palette.fgSubtle)
                            )
                            .font(.system(size: 15))
                            .textFieldStyle(.plain)
                            .autocorrectionDisabled()
                            .focused($searchFocused)
                        }
                        if !query.isEmpty {
                            Button {
                                query = ""
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.system(size: 15))
                                    .foregroundStyle(palette.fgSubtle)
                            }
                            .accessibilityLabel("Clear search")
                        }
                    }
                    .padding(.horizontal, 14)
                    .frame(height: 44)
                    .liquidGlass(in: Capsule())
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
        var results: [UnifiedBot] = []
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
                if scope == .needsYou && thread?.status.isNeedsInput != true { continue }
                if scope == .working {
                    let busy = bot.status == "working" || (bot.activeDelegationCount ?? 0) > 0 || thread?.status.isRunning == true
                    if !busy { continue }
                }
                if !trimmed.isEmpty {
                    let hit = bot.name.localizedCaseInsensitiveContains(trimmed)
                        || (bot.role?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (source.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (thread.map { prefs.title($0).localizedCaseInsensitiveContains(trimmed) } ?? false)
                    if !hit { continue }
                }
                results.append(UnifiedBot(
                    envId: source.envId,
                    machineName: source.name,
                    machineOnline: source.online,
                    bot: bot,
                    thread: thread
                ))
            }
        }
        return results.sorted { ($0.thread?.updatedAt ?? $0.bot.updatedAt ?? "") > ($1.thread?.updatedAt ?? $1.bot.updatedAt ?? "") }
    }

    private struct ThreadGroup: Identifiable {
        let id: String
        let name: String
        let items: [UnifiedThread]
    }

    private var threadGroups: [ThreadGroup] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        var pinned: [UnifiedThread] = []
        var others: [UnifiedThread] = []

        for source in connectedWorkspaces {
            let botThreadIds = Set(source.workspace.agents.compactMap(\.threadId))
            for thread in source.workspace.threads {
                if botThreadIds.contains(thread.id) { continue }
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
                if !archived && prefs.pinned(thread) {
                    pinned.append(entry)
                } else {
                    others.append(entry)
                }
            }
        }

        let sortedPinned = pinned.sorted { $0.thread.updatedAt > $1.thread.updatedAt }
        var result = Dictionary(grouping: others, by: { $0.thread.projectName }).compactMap { name, items -> ThreadGroup? in
            let ordered = items.sorted { $0.thread.updatedAt > $1.thread.updatedAt }
            guard !ordered.isEmpty else { return nil }
            return ThreadGroup(id: "project-\(name)", name: name, items: ordered)
        }.sorted { ($0.items.first?.thread.updatedAt ?? "") > ($1.items.first?.thread.updatedAt ?? "") }

        if !sortedPinned.isEmpty {
            result.insert(ThreadGroup(id: "pinned", name: "Pinned", items: sortedPinned), at: 0)
        }
        return result
    }
}
