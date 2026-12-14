import ScuttleCore
import SwiftUI

struct DrawerView: View {
    let store: ScuttleStore
    let selected: String?
    let navigate: (ShellRoute) -> Void
    let present: (ShellSheet) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var searching = false
    @State private var query = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            header
            newThread
            if let error = store.activeConnection?.lastError {
                Text(error).font(.footnote).foregroundStyle(palette.danger).padding(.horizontal, 16)
            }

            ScuttleScroll {
                if !searching {
                    BotsStrip(store: store, agents: visibleBots, navigate: navigate)
                        .padding(.top, 18)
                }
                if snapshot {
                    VStack(spacing: 0) { groups }
                } else {
                    LazyVStack(spacing: 0) { groups }
                }
            }
            .refreshable { await store.refreshActiveWorkspace() }

            DrawerFooter(store: store) { present(.settings) }
        }
        .foregroundStyle(palette.fg)
        .buttonStyle(.plain)
    }

    private var header: some View {
        HStack {
            if searching {
                TextField(
                    "Search threads", text: $query, prompt: Text("Search threads").foregroundStyle(palette.fgSubtle)
                )
                .textFieldStyle(.plain).focused($focused)
                .onAppear { focused = true }
            } else {
                EnvPill(store: store) { present(.environments) }
            }
            Spacer(minLength: 0)
            Button {
                searching.toggle()
                query = ""
            } label: {
                Image(systemName: searching ? "xmark" : "magnifyingglass")
                    .foregroundStyle(palette.fgMuted).frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel(searching ? "Close search" : "Search")
        }
        .padding(.horizontal, 16).padding(.top, 8)
    }

    private var newThread: some View {
        Button {
            navigate(.draft(UUID()))
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "plus")
                Text("New thread").fixedSize()
                Spacer(minLength: 0)
                Text(prefs.project(in: store.activeWorkspace)?.name ?? "")
                    .font(.footnote).opacity(0.55).lineLimit(1)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(palette.onPrimary)
            .padding(.horizontal, 14).frame(minHeight: 44)
            .background(palette.primaryFill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .padding(.horizontal, 12).padding(.top, 10)
    }

    private struct Group: Identifiable {
        let id: String
        let name: String
        let threads: [ThreadItem]
    }

    private var visibleBots: [AgentItem] {
        let hidden = Set(store.activeWorkspace.threads.filter { prefs.archived($0) }.map(\.id))
        return store.activeWorkspace.agents.filter { bot in
            guard let thread = bot.threadId else { return true }
            return !hidden.contains(thread)
        }
    }

    private var sections: [Group] {
        let bots = Set(store.activeWorkspace.agents.compactMap(\.threadId))
        let includeArchived = searching && !query.isEmpty
        let matches = store.filteredThreads(query: query, filter: .all, includeArchived: includeArchived)
        let threads: [ThreadItem]
        if !query.isEmpty && prefs.hasLocalTitles {
            let ids = Set(matches.map(\.id))
            threads = store.filteredThreads(query: "", filter: .all, includeArchived: includeArchived).filter { item in
                let title = prefs.title(item)
                if title == item.title { return ids.contains(item.id) }
                return [title, item.branch, item.projectName].contains { $0.localizedCaseInsensitiveContains(query) }
            }
        } else {
            threads = matches
        }

        var pinned: [ThreadItem] = []
        var others: [ThreadItem] = []
        for thread in threads {
            let archived = prefs.archived(thread)
            if !searching && (archived || bots.contains(thread.id)) { continue }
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

    @ViewBuilder private var groups: some View {
        let list = sections
        if list.isEmpty {
            Text(searching ? "No matching threads" : "No threads yet")
                .font(.footnote).foregroundStyle(palette.fgSubtle).padding(24)
        }
        ForEach(list) { group in
            HStack {
                Image(systemName: group.id == "pinned" ? "pin" : "folder").foregroundStyle(palette.fgFaint)
                Text(group.name).fontWeight(.semibold)
                Spacer()
                Text("\(group.threads.count)").font(.caption).foregroundStyle(palette.fgSubtle)
            }
            .font(.footnote).foregroundStyle(palette.fgMuted)
            .padding(.horizontal, 20).padding(.top, group.id == list.first?.id ? 14 : 20).padding(.bottom, 4)

            ForEach(group.threads) { thread in
                DrawerRow(store: store, thread: thread, selected: thread.id == selected, present: present) {
                    navigate(.thread(thread.id))
                }
                .padding(.horizontal, 8)
            }
        }
    }
}

private struct BotsStrip: View {
    let store: ScuttleStore
    let agents: [AgentItem]
    let navigate: (ShellRoute) -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Bots").font(.footnote.weight(.medium)).foregroundStyle(palette.fgSubtle).padding(.leading, 20)
            HorizontalStrip {
                HStack(spacing: 12) {
                    ForEach(agents) { bot in
                        botButton(bot)
                    }
                    Button {
                        navigate(.draft(UUID()))
                    } label: {
                        VStack(spacing: 6) {
                            Image(systemName: "plus").font(.body).frame(width: 38, height: 38)
                                .background(palette.chipFill, in: Circle()).padding(2)
                            Text("New")
                        }
                        .frame(width: 48).contentShape(Rectangle())
                    }
                }
                .font(.caption).lineLimit(1).padding(.horizontal, 16).padding(.vertical, 4)
            }
        }
    }

    private func isBotThreadActive(_ bot: AgentItem) -> Bool {
        guard let id = bot.threadId else { return false }
        return store.liveActivity(for: id)?.isActive == true
            || store.activeWorkspace.threads.contains { $0.id == id && $0.status.isRunning }
    }

    private func botButton(_ bot: AgentItem) -> some View {
        let working = bot.status == "working" || (bot.activeDelegationCount ?? 0) > 0 || isBotThreadActive(bot)
        return Button {
            if let id = bot.threadId { navigate(.thread(id)) }
        } label: {
            VStack(spacing: 6) {
                BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 38, mood: working ? .working : .idle)
                    .padding(2)
                    .overlay { Circle().stroke(working ? palette.accent : .clear, lineWidth: 2) }
                Text(bot.name)
            }
            .frame(width: 48).contentShape(Rectangle())
        }
        .disabled(bot.threadId == nil)
        .accessibilityValue(working ? "Working" : "Idle")
    }
}

private struct DrawerFooter: View {
    let store: ScuttleStore
    let settings: () -> Void
    @Environment(\.palette) private var palette

    var body: some View {
        let account = AccountSummary(auth: store.auth)
        Hairline()
        HStack(spacing: 10) {
            Text(String(account.name.prefix(1)).uppercased())
                .frame(width: 32, height: 32).background(palette.chipFill, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(account.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text("\(store.environments.count) machines · \(store.onlineEnvironmentCount) online")
                    .font(.caption).foregroundStyle(palette.fgSubtle)
            }
            Spacer()
            Button(action: settings) {
                Image(systemName: "gearshape").frame(width: 44, height: 44).contentShape(Rectangle())
            }.accessibilityLabel("Settings")
        }
        .padding(16)
    }
}
