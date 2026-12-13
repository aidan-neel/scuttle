import ScuttleCore
import SwiftUI

struct InboxScreen: View {
    let store: ScuttleStore
    let onOpenThread: (String) -> Void

    @Environment(\.palette) private var palette
    @State private var query = ""
    @State private var isSearching = false
    @State private var filter = ThreadFilterMode.all
    @State private var isSwitcherPresented = false
    @State private var isComposerPresented = false

    var body: some View {
        ScuttleScroll {
            VStack(alignment: .leading, spacing: 0) {
                if isSearching {
                    ScuttleField(placeholder: "Search threads", text: $query, systemImage: "magnifyingglass")
                        .padding(.horizontal, 16)
                        .padding(.bottom, 10)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
                filterBar
                botsSection
                threadsSection
                Color.clear.frame(height: 120)
            }
        }
        .background(palette.canvas.ignoresSafeArea())
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .refreshable { await store.refreshActiveWorkspace() }
        .sheet(isPresented: $isSwitcherPresented) {
            EnvironmentSwitcherSheet(store: store)
                .scuttleSheet(palette: palette)
        }
        .sheet(isPresented: $isComposerPresented) {
            NewThreadSheet(store: store, onCreated: onOpenThread)
                .scuttleSheet(palette: palette, detents: [.large])
        }
    }

    private var topBar: some View {
        ChromeTopBar {
            HStack(spacing: 10) {
                ScuttleMarkView(size: 24)
                EnvironmentCapsule(store: store) { isSwitcherPresented = true }
            }
        } trailing: {
            GlassIconButton(systemImage: isSearching ? "xmark" : "magnifyingglass", accessibilityLabel: isSearching ? "Close search" : "Search") {
                toggleSearch()
            }
            GlassIconButton(systemImage: "square.and.pencil", accessibilityLabel: "New thread") {
                Haptics.tap(enabled: store.preferences.hapticsEnabled)
                isComposerPresented = true
            }
        }
    }

    private var filterBar: some View {
        HStack(spacing: 6) {
            ForEach(ThreadFilterMode.allCases) { mode in
                FilterPill(title: mode.rawValue, isSelected: filter == mode, count: count(for: mode)) {
                    Haptics.selection(enabled: store.preferences.hapticsEnabled)
                    withAnimation(Motion.snappy) { filter = mode }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 4)
    }

    @ViewBuilder
    private var botsSection: some View {
        let bots = visibleBots
        if !bots.isEmpty {
            SectionHeader(title: "Bots") {
                Button {
                    isComposerPresented = true
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(palette.fgFaint)
                        .frame(width: 24, height: 20)
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel("New thread")
            }

            ForEach(Array(bots.enumerated()), id: \.element.id) { index, bot in
                if index > 0 {
                    Hairline(leadingInset: 58)
                }
                Button {
                    open(bot.threadId)
                } label: {
                    BotRow(agent: bot, subtitle: subtitle(for: bot))
                }
                .buttonStyle(RowButtonStyle())
                .disabled(bot.threadId == nil)
            }
        }
    }

    @ViewBuilder
    private var threadsSection: some View {
        let threads = visibleThreads
        SectionHeader(title: "Threads")

        if threads.isEmpty {
            InboxEmptyState(
                title: emptyTitle,
                message: emptyMessage,
                actionTitle: filter == .all && query.isEmpty ? "New thread" : nil,
                action: { isComposerPresented = true }
            )
        } else {
            ForEach(Array(threads.enumerated()), id: \.element.id) { index, thread in
                if index > 0 {
                    Hairline(leadingInset: 44)
                }
                Button {
                    open(thread.id)
                } label: {
                    ThreadRow(thread: thread)
                }
                .buttonStyle(RowButtonStyle())
            }
        }
    }

    private var botThreadIds: Set<String> {
        Set(store.activeWorkspace.agents.compactMap(\.threadId))
    }

    private var visibleBots: [AgentItem] {
        let agents = store.activeWorkspace.agents
        guard filter != .all || !query.isEmpty else { return agents }

        let visibleThreadIds = Set(store.filteredThreads(query: query, filter: filter).map(\.id))
        return agents.filter { agent in
            guard let threadId = agent.threadId else { return false }
            return visibleThreadIds.contains(threadId) || agent.name.localizedCaseInsensitiveContains(query)
        }
    }

    private var visibleThreads: [ThreadItem] {
        let owned = botThreadIds
        return store.filteredThreads(query: query, filter: filter).filter { !owned.contains($0.id) }
    }

    private func count(for mode: ThreadFilterMode) -> Int? {
        switch mode {
        case .all, .pinned: nil
        case .active, .needsInput: store.filteredThreads(query: "", filter: mode).count
        }
    }

    private func subtitle(for bot: AgentItem) -> String {
        if let threadId = bot.threadId, let live = store.liveActivity(for: threadId), live.isActive, let phrase = live.activity.phrase {
            return phrase
        }
        return bot.purpose ?? bot.role ?? "Idle"
    }

    private var emptyTitle: String {
        query.isEmpty ? "Nothing here yet" : "No matches"
    }

    private var emptyMessage: String {
        if !query.isEmpty {
            return "No thread on \(store.activeEnvironment?.name ?? "this machine") matches “\(query)”."
        }
        switch filter {
        case .all: return "Start a thread and it runs on \(store.activeEnvironment?.name ?? "your machine")."
        case .active: return "No agents are working right now."
        case .needsInput: return "Nothing is waiting on you."
        case .pinned: return "Pin a thread to keep it at the top."
        }
    }

    private func toggleSearch() {
        withAnimation(Motion.snappy) {
            isSearching.toggle()
            if !isSearching { query = "" }
        }
    }

    private func open(_ threadId: String?) {
        guard let threadId else { return }
        Haptics.tap(enabled: store.preferences.hapticsEnabled)
        onOpenThread(threadId)
    }
}
