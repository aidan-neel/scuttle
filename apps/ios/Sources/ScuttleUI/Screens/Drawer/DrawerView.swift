import ScuttleCore
import SwiftUI

struct DrawerView: View {
    let store: ScuttleStore
    let selected: String?
    let navigate: (String?, ShellRoute) -> Void
    let compose: () -> Void
    let present: (ShellSheet) -> Void
    let onArchiveActive: (() -> Void)?

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var query = ""
    @State private var scope: SearchScope = .all
    @State private var showPinned = true
    @State private var showWorkerHistory = false
    @FocusState private var searchFocused: Bool

    var body: some View {
        let index = DrawerIndex(store: store, prefs: prefs, query: query, scope: scope)
        let isFiltering = index.isFiltering

        ScuttleScroll {
            if snapshot {
                VStack(alignment: .leading, spacing: 0) { listing(index) }
                    .padding(.bottom, 16)
            } else {
                LazyVStack(alignment: .leading, spacing: 0) { listing(index) }
                    .padding(.bottom, 16)
            }
        }
        .refreshable { await store.refreshAccountAndWorkspaces() }
        .safeAreaInset(edge: .top, spacing: 0) { header }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            DrawerDock(
                query: $query, scope: $scope, searchFocused: $searchFocused,
                isSearching: searchFocused || isFiltering, endSearch: endSearch,
                openSettings: { present(.settings) }, compose: compose
            )
        }
        .foregroundStyle(palette.fg)
        .buttonStyle(.plain)
    }

    @ViewBuilder private func listing(_ index: DrawerIndex) -> some View {
        let bots = index.bots
        let threads = index.threads

        connectionNotice

        if index.isFiltering {
            searchResults(bots: bots, threads: threads)
        } else {
            botRows(bots)
            library(threads)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 10) {
                ScuttleMarkView(size: 26).accessibilityHidden(true)
                ScuttleWordmark(size: 28).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                workspaceMenu
            }
            machineLine
        }
        .padding(.leading, 24)
        .padding(.trailing, 16)
        .padding(.top, 4)
        .padding(.bottom, 6)
        .background {
            LinearGradient(
                stops: [
                    .init(color: palette.sidebar, location: 0),
                    .init(color: palette.sidebar.opacity(0.9), location: 0.65),
                    .init(color: palette.sidebar.opacity(0), location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
            .padding(.bottom, -18)
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
        }
    }

    private var workspaceMenu: some View {
        ActionMenu {
            Button("Usage & Limits", icon: .chartLine) { present(.usage) }
            Button("Providers", icon: .codeSquare) { present(.providers) }
            Button("Environments", icon: .monitor) { present(.environments) }
        } label: {
            ScuttleIcon(.dots, size: 22)
                .foregroundStyle(palette.fg)
                .frame(width: 48, height: 48)
                .scuttleGlassControl(in: Circle())
                .contentShape(Circle())
        }
        .accessibilityLabel("Workspace menu")
    }

    @ViewBuilder private var machineLine: some View {
        if !store.environments.isEmpty {
            Button { present(.environments) } label: {
                HStack(spacing: 7) {
                    OnlineDot(online: store.activeEnvironment?.isOnline == true)
                    Text(store.activeEnvironment.map(prefs.name) ?? "Choose a machine")
                        .lineLimit(1)
                    ScuttleIcon(.chevronRight, size: 15)
                }
                .font(.geist(size: 15))
                .foregroundStyle(palette.fgSubtle)
                .frame(minHeight: 36)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle(pressedScale: 0.97))
            .accessibilityHint("Shows environments")
        }
    }

    @ViewBuilder private var connectionNotice: some View {
        if let error = store.environmentsError {
            Text(error).font(.geist(.footnote)).foregroundStyle(palette.warning).padding(.horizontal, 24)
        } else if store.environments.isEmpty && !store.environmentsLoading {
            VStack(alignment: .leading, spacing: 6) {
                Text("No environment connected")
                    .font(.geist(size: 17, weight: .semibold))
                Text("Pair a machine or add a server URL to sync bots, projects, and providers.")
                    .font(.geist(size: 15))
                    .foregroundStyle(palette.fgSubtle)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Set up a machine") { present(.environments) }
                    .font(.geist(size: 15, weight: .semibold))
                    .foregroundStyle(palette.onPrimary)
                    .padding(.horizontal, 16)
                    .frame(height: 40)
                    .scuttlePrimaryButton(in: Capsule())
                    .buttonStyle(PressableStyle())
                    .padding(.top, 6)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(palette.raised, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        } else if let error = store.activeConnection?.lastError {
            HStack(spacing: 10) {
                Text(error)
                    .font(.geist(size: 15))
                    .foregroundStyle(palette.danger)
                    .lineLimit(2)
                Spacer(minLength: 6)
                Button("Environments") { present(.environments) }
                    .font(.geist(size: 14, weight: .medium))
                    .foregroundStyle(palette.fg)
                    .padding(.horizontal, 14)
                    .frame(height: 36)
                    .scuttleGlassControl(in: Capsule())
                    .buttonStyle(PressableStyle())
            }
            .padding(.leading, 24)
            .padding(.trailing, 16)
            .padding(.vertical, 8)
        }
    }

    @ViewBuilder private func botRows(_ bots: [UnifiedBot]) -> some View {
        HStack {
            Text("Bots")
                .foregroundStyle(palette.fgSubtle)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button { present(.createBot) } label: {
                Label("New bot", icon: .plus)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
        }
        .font(.geist(size: 15, weight: .semibold))
        .padding(.horizontal, 24)

        if bots.isEmpty {
            Text(botEmptyState)
                .font(.geist(size: 15))
                .foregroundStyle(palette.fgSubtle)
                .padding(.horizontal, 24)
                .padding(.vertical, 8)
        } else {
            ForEach(bots, content: botRow)
        }
    }

    private var botEmptyState: String {
        if store.environmentsLoading || store.connections.values.contains(where: { $0.refreshing }) {
            return "Loading bots…"
        }
        if store.environmentsError != nil || store.connections.values.contains(where: { $0.lastError != nil }) {
            return "Couldn’t load all bots. Pull to retry."
        }
        if store.environments.contains(where: { !$0.isOnline }) {
            return "No bots on connected machines"
        }
        return "You have no bots"
    }

    private func botRow(_ entry: UnifiedBot) -> some View {
        BotListRow(store: store, entry: entry, showsMachine: showsMachine) {
            if let id = entry.bot.threadId { navigate(entry.envId, .thread(id)) }
        }
    }

    @ViewBuilder private func library(_ threads: [UnifiedThread]) -> some View {
        let pinned = threads.filter { prefs.pinned($0.thread) }
        let unpinned = threads.filter { !prefs.pinned($0.thread) }
        let recents = unpinned.filter { !$0.thread.isIdleWorker }
        let workers = unpinned.filter(\.thread.isIdleWorker)

        if !pinned.isEmpty {
            collapsibleHeader("Pinned", count: nil, isExpanded: $showPinned)
            if showPinned { threadRows(pinned) }
        }

        if !recents.isEmpty {
            sectionHeader("Recents")
            threadRows(recents)
        }

        if !workers.isEmpty {
            collapsibleHeader("Worker history", count: workers.count, isExpanded: $showWorkerHistory)
            if showWorkerHistory { threadRows(workers) }
        }
    }

    @ViewBuilder private func searchResults(bots: [UnifiedBot], threads: [UnifiedThread]) -> some View {
        if bots.isEmpty && threads.isEmpty {
            VStack(spacing: 10) {
                Text(query.isEmpty ? "No matching conversations" : "No matches for “\(query)”")
                    .font(.geist(size: 17, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                    .multilineTextAlignment(.center)
                Button("Clear search", action: endSearch)
                    .font(.geist(size: 15, weight: .medium))
                    .foregroundStyle(palette.accentText)
                    .frame(minHeight: 44)
                    .buttonStyle(PressableStyle())
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 24)
            .padding(.vertical, 48)
        } else {
            if !bots.isEmpty {
                sectionHeader("Bots")
                ForEach(bots, content: botRow)
            }
            if !threads.isEmpty {
                sectionHeader("Threads")
                threadRows(threads)
            }
        }
    }

    private func threadRows(_ items: [UnifiedThread]) -> some View {
        ForEach(items) { entry in
            DrawerRow(
                store: store,
                thread: entry.thread,
                selected: entry.thread.id == selected,
                machineName: showsMachine ? entry.machineName : nil,
                machineOnline: entry.machineOnline,
                present: present,
                onArchiveActive: onArchiveActive
            ) {
                navigate(entry.envId, .thread(entry.thread.id))
            }
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(.geist(size: 15, weight: .semibold))
            .foregroundStyle(palette.fgSubtle)
            .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 18)
            .accessibilityAddTraits(.isHeader)
    }

    private func collapsibleHeader(_ title: String, count: Int?, isExpanded: Binding<Bool>) -> some View {
        Button {
            withAnimation(Motion.snappy) { isExpanded.wrappedValue.toggle() }
        } label: {
            HStack(spacing: 8) {
                Text(title)
                    .font(.geist(size: 15, weight: .semibold))
                Spacer(minLength: 8)
                if let count {
                    Text("\(count)")
                        .font(.geist(size: 15).monospacedDigit())
                }
                ScuttleIcon(.chevronDown, size: 17)
                    .rotationEffect(.degrees(isExpanded.wrappedValue ? 0 : -90))
            }
            .foregroundStyle(palette.fgSubtle)
            .padding(.horizontal, 12)
            .frame(minHeight: 40)
        }
        .buttonStyle(RowButtonStyle())
        .padding(.horizontal, 12)
        .padding(.top, 18)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(isExpanded.wrappedValue ? "Expanded" : "Collapsed")
    }

    private var showsMachine: Bool {
        store.environments.count > 1
    }

    private func endSearch() {
        query = ""
        scope = .all
        searchFocused = false
    }
}
