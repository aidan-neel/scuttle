import ScuttleCore
import SwiftUI

struct ResolvedEnvironment {
    let name: String?
    let online: Bool

    @MainActor
    init(store: ScuttleStore, prefs: WorkspacePreferences, hostId: String?, bot: AgentItem? = nil, thread: ThreadItem?) {
        self.init(store: store, prefs: prefs, hostId: hostId, binding: bot?.environment ?? thread?.environment)
    }

    @MainActor
    init(store: ScuttleStore, prefs: WorkspacePreferences, hostId: String?, binding: EnvironmentBinding?) {
        let effectiveId = binding?.id ?? hostId
        let linked = store.environments.first { $0.id == effectiveId }
        let host = store.environments.first { $0.id == hostId }

        name = linked.map(prefs.name) ?? binding?.name ?? host.map(prefs.name)
        online = linked?.isOnline ?? (binding == nil && store.environments.isEmpty)
    }
}

@MainActor
struct DrawerIndex {
    let store: ScuttleStore
    let prefs: WorkspacePreferences
    let query: String
    let scope: SearchScope
    var selected: String? = nil

    var isFiltering: Bool {
        !trimmedQuery.isEmpty || scope != .all
    }

    func isCurrent(_ entry: UnifiedBot) -> Bool {
        selected != nil && entry.envId == store.activeEnvironmentId && entry.bot.threadId == selected
    }

    var bots: [UnifiedBot] {
        let trimmed = trimmedQuery
        var byBotId: [String: UnifiedBot] = [:]
        for source in connectedWorkspaces {
            let threadsById = Dictionary(uniqueKeysWithValues: source.workspace.threads.map { ($0.id, $0) })
            for bot in source.workspace.agents {
                let thread = bot.threadId.flatMap { threadsById[$0] }
                let machine = ResolvedEnvironment(
                    store: store, prefs: prefs, hostId: source.envId, bot: bot, thread: thread)
                let entry = UnifiedBot(
                    envId: source.envId,
                    machineName: machine.name,
                    machineOnline: machine.online,
                    bot: bot,
                    thread: thread
                )
                if scope == .archived && thread.map(prefs.archived) != true { continue }
                if scope == .working {
                    let busy = bot.status == "working" || (bot.activeDelegationCount ?? 0) > 0 || thread?.status.isRunning == true
                    if !busy { continue }
                }
                if !trimmed.isEmpty {
                    let hit = bot.name.localizedCaseInsensitiveContains(trimmed)
                        || (bot.role?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (bot.purpose?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (bot.projectName?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (machine.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (source.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (thread.map { prefs.title($0).localizedCaseInsensitiveContains(trimmed) } ?? false)
                    if !hit { continue }
                }
                if let existing = byBotId[bot.id], !prefer(entry, over: existing) { continue }
                byBotId[bot.id] = entry
            }
        }
        return byBotId.values.filter { scope != .needsYou || $0.needsInput }.sorted { lhs, rhs in
            if (lhs.bot.pinned == true) != (rhs.bot.pinned == true) { return lhs.bot.pinned == true }
            let left = lhs.thread?.updatedAt ?? lhs.bot.updatedAt ?? ""
            let right = rhs.thread?.updatedAt ?? rhs.bot.updatedAt ?? ""
            return left == right ? lhs.bot.id < rhs.bot.id : left > right
        }
    }

    static func stabilized(_ fresh: [UnifiedBot], preserving order: [String]) -> [UnifiedBot] {
        guard !order.isEmpty else { return fresh }

        let rank = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($0.element, $0.offset) })
        let freshRank = Dictionary(uniqueKeysWithValues: fresh.enumerated().map { ($0.element.id, $0.offset) })

        return fresh.sorted { lhs, rhs in
            let lhsPinned = lhs.bot.pinned == true
            let rhsPinned = rhs.bot.pinned == true
            if lhsPinned != rhsPinned { return lhsPinned }

            switch (rank[lhs.id], rank[rhs.id]) {
            case let (left?, right?):
                return left < right
            case (.some, .none):
                return false
            case (.none, .some):
                return true
            case (.none, .none):
                return (freshRank[lhs.id] ?? 0) < (freshRank[rhs.id] ?? 0)
            }
        }
    }

    private func prefer(_ entry: UnifiedBot, over existing: UnifiedBot) -> Bool {
        if isCurrent(entry) != isCurrent(existing) { return isCurrent(entry) }
        let ownerOnline = store.environments.first { $0.id == entry.envId }?.isOnline == true
        let otherOnline = store.environments.first { $0.id == existing.envId }?.isOnline == true
        if ownerOnline != otherOnline { return ownerOnline }
        if (entry.thread != nil) != (existing.thread != nil) { return entry.thread != nil }
        if entry.machineOnline != existing.machineOnline { return entry.machineOnline }

        let entryStamp = entry.thread?.updatedAt ?? entry.bot.updatedAt ?? ""
        let existingStamp = existing.thread?.updatedAt ?? existing.bot.updatedAt ?? ""
        if entryStamp != existingStamp { return entryStamp > existingStamp }

        return entry.envId == store.activeEnvironmentId
    }

    var threads: [UnifiedThread] {
        let trimmed = trimmedQuery
        let allBotThreadIds = Set(connectedWorkspaces.flatMap { $0.workspace.agents.compactMap(\.threadId) })
        var byThreadId: [String: UnifiedThread] = [:]

        for source in connectedWorkspaces {
            for thread in source.workspace.threads {
                if allBotThreadIds.contains(thread.id) || (thread.isWorker && !isFiltering) { continue }
                let machine = ResolvedEnvironment(store: store, prefs: prefs, hostId: source.envId, thread: thread)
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
                        || thread.worker?.title.localizedCaseInsensitiveContains(trimmed) == true
                        || thread.projectName.localizedCaseInsensitiveContains(trimmed)
                        || (machine.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
                        || (source.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
                    if !hit { continue }
                }
                let entry = UnifiedThread(
                    envId: source.envId,
                    machineName: machine.name,
                    machineOnline: machine.online,
                    thread: thread
                )
                if let existing = byThreadId[thread.id] {
                    if entry.machineOnline != existing.machineOnline ? entry.machineOnline : entry.thread.updatedAt > existing.thread.updatedAt {
                        byThreadId[thread.id] = entry
                    }
                } else {
                    byThreadId[thread.id] = entry
                }
            }
        }

        let ordered = byThreadId.values.sorted { lhs, rhs in
            let left = lhs.thread.updatedAt
            let right = rhs.thread.updatedAt
            return left == right ? lhs.thread.id < rhs.thread.id : left > right
        }
        let pinned = ordered.filter { !prefs.archived($0.thread) && prefs.pinned($0.thread) }
        let others = ordered.filter { prefs.archived($0.thread) || !prefs.pinned($0.thread) }

        return pinned + others
    }

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var connectedWorkspaces: [(envId: String?, name: String?, workspace: WorkspaceSnapshot)] {
        if store.environments.isEmpty {
            return [(store.activeEnvironmentId, nil, store.activeWorkspace)]
        }
        var items: [(String?, String?, WorkspaceSnapshot)] = []
        for env in store.environments {
            if let ws = store.connections[env.id]?.workspace {
                items.append((env.id, prefs.name(env), ws))
            }
        }
        if items.isEmpty {
            let activeName = store.activeEnvironment.map(prefs.name)
            return [(store.activeEnvironmentId, activeName, store.activeWorkspace)]
        }
        return items
    }
}
