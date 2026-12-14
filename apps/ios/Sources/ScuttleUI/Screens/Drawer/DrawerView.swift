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
    let navigate: (ShellRoute) -> Void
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
        if store.environments.count > 1 {
            envSegmentBar
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 10)
        }

        if let error = store.activeConnection?.lastError {
            Text(error)
                .font(.footnote)
                .foregroundStyle(palette.danger)
                .padding(.horizontal, 16)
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
            .accessibilityLabel("Settings")

            Spacer(minLength: 0)

            Button { present(.environments) } label: {
                HStack(spacing: 7) {
                    OnlineDot(online: store.activeEnvironment?.isOnline == true)
                    Text(store.activeEnvironment.map(prefs.name) ?? "Scuttle")
                        .font(.system(size: 14, weight: .medium))
                        .lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(palette.fgSubtle)
                }
                .padding(.horizontal, 12)
                .frame(height: 36)
                .liquidGlass(in: Capsule())
            }
            .accessibilityLabel("Switch environment")

            Spacer(minLength: 0)

            Button {
                Haptics.selection(enabled: store.preferences.hapticsEnabled)
                navigate(.draft(UUID()))
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 17, weight: .medium))
                    .frame(width: 40, height: 40)
                    .liquidGlass(in: Circle())
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel("New thread")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(palette.sidebar.opacity(0.92))
    }

    private var envSegmentBar: some View {
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        return HStack(spacing: 2) {
            ForEach(store.environments.prefix(3)) { env in
                let active = env.id == store.activeEnvironmentId
                Button {
                    Task { await store.selectEnvironment(env.id) }
                } label: {
                    HStack(spacing: 5) {
                        OnlineDot(online: env.isOnline)
                        Text(prefs.name(env))
                            .font(.system(size: 12.5, weight: active ? .medium : .regular))
                            .lineLimit(1)
                    }
                    .foregroundStyle(active ? palette.fg : palette.fgMuted)
                    .frame(maxWidth: .infinity, minHeight: 30)
                    .background(
                        active ? palette.raised : .clear,
                        in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                    )
                }
            }
        }
        .padding(3)
        .background(palette.panel, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.75) }
    }

    private var botsSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            sectionHeader("Bots", count: matchingBots.count)
            ForEach(matchingBots) { bot in
                BotListRow(
                    store: store,
                    bot: bot,
                    thread: bot.threadId.flatMap { id in
                        store.activeWorkspace.threads.first { $0.id == id }
                    }
                ) {
                    if let id = bot.threadId { navigate(.thread(id)) }
                }
            }
        }
        .padding(.top, 4)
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
                        Text("\(group.threads.count)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(palette.fgFaint)
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 16)
                    .padding(.bottom, 6)

                    ForEach(group.threads) { thread in
                        DrawerRow(
                            store: store,
                            thread: thread,
                            selected: thread.id == selected,
                            present: present,
                            onArchiveActive: onArchiveActive
                        ) {
                            navigate(.thread(thread.id))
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

            HStack(spacing: 10) {
                Menu {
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
            .padding(.horizontal, 14)
        }
        .padding(.top, 8)
        .padding(.bottom, snapshot ? 10 : 12)
    }

    private func sectionHeader(_ title: String, count: Int) -> some View {
        HStack {
            Text(title)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(palette.fgMuted)
            Spacer()
            Text("\(count)")
                .font(.caption.monospacedDigit())
                .foregroundStyle(palette.fgFaint)
        }
        .padding(.horizontal, 18)
        .padding(.top, 10)
        .padding(.bottom, 4)
    }

    private var isFiltering: Bool {
        !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || scope != .all
    }

    private var matchingBots: [AgentItem] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let threadsById = Dictionary(uniqueKeysWithValues: store.activeWorkspace.threads.map { ($0.id, $0) })
        return store.activeWorkspace.agents.filter { bot in
            let thread = bot.threadId.flatMap { threadsById[$0] }
            let archived = thread.map { prefs.archived($0) } ?? false
            if scope == .archived {
                guard archived else { return false }
            } else if archived {
                return false
            }
            if scope == .needsYou && thread?.status.isNeedsInput != true { return false }
            if scope == .working {
                let busy = bot.status == "working" || (bot.activeDelegationCount ?? 0) > 0 || thread?.status.isRunning == true
                if !busy { return false }
            }
            guard !trimmed.isEmpty else { return true }
            return bot.name.localizedCaseInsensitiveContains(trimmed)
                || (bot.role?.localizedCaseInsensitiveContains(trimmed) ?? false)
                || (thread.map { prefs.title($0).localizedCaseInsensitiveContains(trimmed) } ?? false)
        }
    }

    private struct Group: Identifiable {
        let id: String
        let name: String
        let threads: [ThreadItem]
    }

    private var threadGroups: [Group] {
        let bots = Set(store.activeWorkspace.agents.compactMap(\.threadId))
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let includeArchived = scope == .archived || !trimmed.isEmpty || prefs.hasLocalUnarchivedOverrides
        let filter: ThreadFilterMode = switch scope {
        case .needsYou: .needsInput
        case .working: .active
        case .all, .archived: .all
        }
        let matches = store.filteredThreads(query: trimmed, filter: filter, includeArchived: includeArchived)
        let threads: [ThreadItem]
        if !trimmed.isEmpty && prefs.hasLocalTitles {
            let ids = Set(matches.map(\.id))
            threads = store.filteredThreads(query: "", filter: filter, includeArchived: includeArchived).filter { item in
                let title = prefs.title(item)
                if title == item.title { return ids.contains(item.id) }
                return [title, item.branch, item.projectName].contains { $0.localizedCaseInsensitiveContains(trimmed) }
            }
        } else {
            threads = matches
        }

        var pinned: [ThreadItem] = []
        var others: [ThreadItem] = []
        for thread in threads {
            if bots.contains(thread.id) { continue }
            let archived = prefs.archived(thread)
            if scope == .archived {
                guard archived else { continue }
            } else if trimmed.isEmpty && archived {
                continue
            }
            if !archived && prefs.pinned(thread) {
                pinned.append(thread)
            } else {
                others.append(thread)
            }
        }

        var result = Dictionary(grouping: others, by: \.projectId).compactMap { id, items -> Group? in
            guard let first = items.first else { return nil }
            return Group(id: "project-\(id)", name: first.projectName, threads: items)
        }.sorted { ($0.threads.first?.updatedAt ?? "") > ($1.threads.first?.updatedAt ?? "") }

        if !pinned.isEmpty { result.insert(Group(id: "pinned", name: "Pinned", threads: pinned), at: 0) }
        return result
    }
}

private struct BotListRow: View {
    let store: ScuttleStore
    let bot: AgentItem
    let thread: ThreadItem?
    let open: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: open) {
            HStack(spacing: 13) {
                BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 42, mood: isWorking ? .working : .idle)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(bot.name)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(palette.fg)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        if let updated = thread?.updatedAt {
                            Text(Formatting.relativeTime(updated))
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(palette.fgSubtle)
                        }
                    }
                    HStack(spacing: 6) {
                        subtitle
                            .font(.system(size: 13.5))
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        if thread?.status.isNeedsInput == true {
                            Circle().fill(palette.warning).frame(width: 8, height: 8)
                        } else if thread?.unreadAt != nil {
                            Circle().fill(palette.accent).frame(width: 8, height: 8)
                        }
                    }
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
        .disabled(bot.threadId == nil)
    }

    private var isWorking: Bool {
        bot.status == "working" || (bot.activeDelegationCount ?? 0) > 0 || thread?.status.isRunning == true
            || (bot.threadId.flatMap { store.liveActivity(for: $0)?.isActive } ?? false)
    }

    @ViewBuilder private var subtitle: some View {
        if thread?.status.isNeedsInput == true {
            HStack(spacing: 4) {
                Image(systemName: "questionmark.circle").font(.caption)
                Text("Needs you")
            }
            .foregroundStyle(palette.warning)
        } else if isWorking {
            let workers = bot.activeDelegationCount ?? 0
            HStack(spacing: 5) {
                WorkingDot()
                Text(workers > 0 ? "Working · \(workers) \(workers == 1 ? "worker" : "workers")" : "Working")
            }
            .foregroundStyle(palette.accentText)
        } else if let phrase = bot.threadId.flatMap({ store.liveActivity(for: $0)?.activity.phrase }), !phrase.isEmpty {
            Text(phrase).foregroundStyle(palette.fgSubtle)
        } else if let role = bot.role, !role.isEmpty {
            Text(role).foregroundStyle(palette.fgSubtle)
        } else {
            Text(thread?.title ?? "Ready").foregroundStyle(palette.fgSubtle)
        }
    }
}
