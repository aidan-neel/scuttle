import ScuttleCore
import SwiftUI

struct DrawerView: View {
    let store: ScuttleStore
    let selected: String?
    let isOpen: Bool
    let navigate: (String?, ShellRoute) -> Void
    let compose: () -> Void
    let present: (ShellSheet) -> Void
    let onThreadRemoved: (UnifiedThread) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var query = ""
    @State private var scope: SearchScope = .all
    @State private var showPinned = true
    @State private var pendingBot: PendingBot?
    @State private var deleting: UnifiedThread?
    @State private var deleteError: String?
    @FocusState private var searchFocused: Bool

    private struct PendingBot: Equatable {
        let env: String?
        let id: String
    }

    var body: some View {
        let index = DrawerIndex(store: store, prefs: prefs, query: query, scope: scope, selected: selected)
        let isFiltering = index.isFiltering
        let bots = index.bots
        let focus = isOpen && !isFiltering ? bots.first(where: { index.isCurrent($0) })?.id : nil

        ScrollViewReader { scroll in
            ScuttleActionList {
                listing(index, bots: bots)
            }
            .onChange(of: isOpen) {
                pendingBot = nil
            }
            .onChange(of: focus) {
                guard focus != nil else { return }
                var transaction = Transaction()
                transaction.disablesAnimations = true
                withTransaction(transaction) { scroll.scrollTo("bots-header", anchor: .top) }
            }
        }
        .task(id: pendingBot) {
            guard let pendingBot else { return }
            try? await Task.sleep(for: .milliseconds(110))
            guard !Task.isCancelled, isOpen else { return }

            self.pendingBot = nil
            openBot(pendingBot.env, threadId: pendingBot.id)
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
        .confirmationDialog(
            "Delete thread?", isPresented: Binding(
                get: { deleting != nil }, set: { if !$0 { deleting = nil } }
            ), titleVisibility: .visible, presenting: deleting
        ) { entry in
            Button("Delete thread", role: .destructive) { delete(entry) }
            Button("Cancel", role: .cancel) {}
        } message: { entry in
            Text(prefs.title(entry.thread))
        }
        .alert("Couldn’t delete thread", isPresented: Binding(
            get: { deleteError != nil }, set: { if !$0 { deleteError = nil } }
        )) {
            Button("OK") {}
        } message: {
            Text(deleteError ?? "")
        }
    }

    private func delete(_ entry: UnifiedThread) {
        Task {
            do {
                try await store.deleteThread(id: entry.thread.id, environmentId: entry.envId)
                onThreadRemoved(entry)
            } catch {
                deleteError = error.localizedDescription
            }
        }
    }

    @ViewBuilder private func listing(_ index: DrawerIndex, bots: [UnifiedBot]) -> some View {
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
        HStack(spacing: 10) {
            ScuttleMarkView(size: 26).accessibilityHidden(true)
            ScuttleWordmark(size: 28).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            workspaceMenu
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
        } label: {
            ScuttleIcon(.dots, size: 22)
                .foregroundStyle(palette.fg)
                .frame(width: 48, height: 48)
                .scuttleGlass(in: Circle())
                .contentShape(Circle())
        }
        .accessibilityLabel("Workspace menu")
    }

    @ViewBuilder private var connectionNotice: some View {
        if store.environmentsError != nil || (!store.environments.isEmpty && WorkspacePool(store).targets.isEmpty
            && !store.environmentsLoading && !store.connections.values.contains(where: { $0.refreshing })) {
            ConnectionRecovery(store: store, retryChat: selected, manage: { present(.environments) })
                .padding(.horizontal, 14).padding(.vertical, 8)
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
        }
    }

    @ViewBuilder private func botRows(_ bots: [UnifiedBot]) -> some View {
        HStack {
            Text("Bots")
                .foregroundStyle(palette.fgSubtle)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button { present(.createBot) } label: {
                NewBotLabel()
            }
            .buttonStyle(PressableStyle(pressedScale: 0.92, navigates: true))
        }
        .font(.geist(size: 15, weight: .medium))
        .padding(.leading, 24)
        .padding(.trailing, 14)
        .id("bots-header")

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
        let active = selected != nil && entry.envId == store.activeEnvironmentId && entry.bot.threadId == selected
        return BotListRow(store: store, entry: entry, showsMachine: showsMachine, selected: active) {
            guard let id = entry.bot.threadId else { return }
            if searchFocused {
                searchFocused = false
                pendingBot = PendingBot(env: entry.envId, id: id)
            } else {
                openBot(entry.envId, threadId: id)
            }
        }
    }

    private func openBot(_ env: String?, threadId: String) {
        var transition = Transaction()
        if scope != .all || !query.isEmpty {
            transition.addAnimationCompletion(criteria: .removed) { endSearch() }
        }
        withTransaction(transition) { navigate(env, .thread(threadId)) }
    }

    @ViewBuilder private func library(_ threads: [UnifiedThread]) -> some View {
        let pinned = threads.filter { prefs.pinned($0.thread) }
        let recents = threads.filter { !prefs.pinned($0.thread) }

        if !pinned.isEmpty {
            pinnedHeader
            if showPinned { threadRows(pinned) }
        }

        if !recents.isEmpty {
            sectionHeader("Recents")
            threadRows(recents)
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
                selected: entry.envId == store.activeEnvironmentId && entry.thread.id == selected,
                machineName: showsMachine ? entry.machineName : nil,
                machineOnline: entry.machineOnline,
                present: present,
                onArchiveActive: { onThreadRemoved(entry) },
                requestDelete: { deleting = entry }
            ) {
                navigate(entry.envId, .thread(entry.thread.id))
            }
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(.geist(size: 15, weight: .medium))
            .foregroundStyle(palette.fgSubtle)
            .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 18)
            .accessibilityAddTraits(.isHeader)
    }

    private var pinnedHeader: some View {
        Button {
            withAnimation(Motion.snappy) { showPinned.toggle() }
        } label: {
            HStack(spacing: 8) {
                Text("Pinned")
                    .font(.geist(size: 15, weight: .medium))
                Spacer(minLength: 8)
                ScuttleIcon(.chevronDown, size: 17)
                    .rotationEffect(.degrees(showPinned ? 0 : -90))
            }
            .foregroundStyle(palette.fgSubtle)
            .padding(.horizontal, 12)
            .frame(minHeight: 40)
        }
        .buttonStyle(RowButtonStyle())
        .padding(.horizontal, 12)
        .padding(.top, 18)
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(showPinned ? "Expanded" : "Collapsed")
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

private struct NewBotLabel: View {
    @Environment(\.scuttlePressed) private var pressed
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 4) {
            ScuttleIcon(.plus, size: 17)
            Text("New bot")
        }
        .padding(.horizontal, 10)
        .frame(minHeight: 34)
        .background(palette.fg.opacity(pressed ? 0.18 : 0), in: Capsule())
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}
