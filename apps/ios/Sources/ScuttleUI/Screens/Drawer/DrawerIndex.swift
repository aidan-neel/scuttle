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
        let workspaces = connectedWorkspaces
        let connectedThreadsById = Dictionary(
            workspaces.flatMap { $0.workspace.threads }.map { ($0.id, $0) },
            uniquingKeysWith: { _, new in new }
        )
        let cloudThreadsById = Dictionary(
            store.cloudThreads.filter { $0.deletedAt == nil }.map { ($0.id, $0.asThreadItem) },
            uniquingKeysWith: { _, new in new }
        )
        let connectedAgentIds = Set(workspaces.flatMap { $0.workspace.agents.map(\.id) })
        let cloudThreadItems = store.cloudThreads.filter { $0.deletedAt == nil }.map(\.asThreadItem)

        for source in workspaces {
            let threadsById = Dictionary(
                source.workspace.threads.map { ($0.id, $0) }, uniquingKeysWith: { _, new in new })
            let delegations = source.workspace.delegations ?? []
            let questions = source.workspace.delegationQuestions ?? []
            for bot in source.workspace.agents {
                let thread = bot.threadId.flatMap { threadsById[$0] }
                let live = bot.threadId.flatMap { store.liveActivity(for: $0, in: source.envId) }
                let activity = AgentActivityResolver.resolve(
                    agent: bot,
                    primaryThread: thread,
                    threads: source.workspace.threads,
                    delegations: delegations,
                    questions: questions,
                    live: live
                )
                let machine = ResolvedEnvironment(
                    store: store, prefs: prefs, hostId: source.envId, bot: bot, thread: thread)
                let entry = UnifiedBot(
                    envId: source.envId,
                    machineName: machine.name,
                    machineOnline: machine.online,
                    bot: bot,
                    thread: thread,
                    activity: activity,
                    unread: thread?.unreadAt != nil
                )
                if !matches(entry, search: trimmed, sourceName: source.name) { continue }
                if let existing = byBotId[bot.id], !prefer(entry, over: existing) { continue }
                byBotId[bot.id] = entry
            }
        }

        for cloudAgent in store.cloudAgents where cloudAgent.deletedAt == nil {
            if connectedAgentIds.contains(cloudAgent.id) { continue }
            let bot = cloudAgent.asAgentItem
            let source = workspaces.first { workspace in
                workspace.workspace.threads.contains { $0.id == cloudAgent.primaryThreadId }
            }
            let thread = connectedThreadsById[cloudAgent.primaryThreadId]
                ?? cloudThreadsById[cloudAgent.primaryThreadId]
            let activityThreads = source?.workspace.threads ?? cloudThreadItems
            let envId = source?.envId ?? cloudAgent.environmentId
            let live = store.liveActivity(for: cloudAgent.primaryThreadId, in: envId)
            let activity = AgentActivityResolver.resolve(
                agent: bot,
                primaryThread: thread,
                threads: activityThreads,
                delegations: source?.workspace.delegations ?? [],
                questions: source?.workspace.delegationQuestions ?? [],
                live: live
            )
            let machine = ResolvedEnvironment(
                store: store, prefs: prefs, hostId: cloudAgent.environmentId, bot: bot, thread: thread)
            let entry = UnifiedBot(
                envId: cloudAgent.environmentId,
                machineName: machine.name,
                machineOnline: machine.online,
                bot: bot,
                thread: thread,
                activity: activity,
                unread: thread?.unreadAt != nil
            )
            if !matches(entry, search: trimmed, sourceName: machine.name) { continue }
            if let existing = byBotId[bot.id], !prefer(entry, over: existing) { continue }
            byBotId[bot.id] = entry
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

    private func matches(_ entry: UnifiedBot, search trimmed: String, sourceName: String?) -> Bool {
        let thread = entry.thread
        let bot = entry.bot
        if scope == .archived && thread.map(prefs.archived) != true { return false }
        if scope == .working && !entry.activity.isWorking { return false }
        guard !trimmed.isEmpty else { return true }
        return bot.name.localizedCaseInsensitiveContains(trimmed)
            || (bot.role?.localizedCaseInsensitiveContains(trimmed) ?? false)
            || (bot.purpose?.localizedCaseInsensitiveContains(trimmed) ?? false)
            || (bot.projectName?.localizedCaseInsensitiveContains(trimmed) ?? false)
            || (entry.machineName?.localizedCaseInsensitiveContains(trimmed) ?? false)
            || (sourceName?.localizedCaseInsensitiveContains(trimmed) ?? false)
            || (thread.map { prefs.title($0).localizedCaseInsensitiveContains(trimmed) } ?? false)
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
        let workspaces = connectedWorkspaces
        let allBotThreadIds = Set(
            workspaces.flatMap { $0.workspace.agents.compactMap(\.threadId) }
                + store.cloudAgents.filter { $0.deletedAt == nil }.map(\.primaryThreadId)
        )
        var byThreadId: [String: UnifiedThread] = [:]

        let connectedThreadsById = Dictionary(
            workspaces.flatMap { $0.workspace.threads }.map { ($0.id, $0) },
            uniquingKeysWith: { _, new in new }
        )
        for source in workspaces {
            for thread in source.workspace.threads {
                if allBotThreadIds.contains(thread.id) || (thread.isWorker && !isFiltering) { continue }
                let machine = ResolvedEnvironment(store: store, prefs: prefs, hostId: source.envId, thread: thread)
                guard matches(thread, machine: machine, sourceName: source.name, search: trimmed) else { continue }
                let entry = UnifiedThread(
                    envId: source.envId,
                    machineName: machine.name,
                    machineOnline: machine.online,
                    thread: thread
                )
                insert(entry, into: &byThreadId)
            }
        }

        for cloudThread in store.cloudThreads where cloudThread.deletedAt == nil {
            let thread = cloudThread.asThreadItem
            if connectedThreadsById[thread.id] != nil { continue }
            if allBotThreadIds.contains(thread.id) || (thread.isWorker && !isFiltering) { continue }
            let machine = ResolvedEnvironment(
                store: store, prefs: prefs, hostId: cloudThread.environmentId,
                binding: cloudThread.environmentBinding
            )
            guard matches(thread, machine: machine, sourceName: machine.name, search: trimmed) else { continue }
            let entry = UnifiedThread(
                envId: cloudThread.environmentId,
                machineName: machine.name,
                machineOnline: machine.online,
                thread: thread
            )
            insert(entry, into: &byThreadId)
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

    private func matches(
        _ thread: ThreadItem,
        machine: ResolvedEnvironment,
        sourceName: String?,
        search trimmed: String
    ) -> Bool {
        let archived = prefs.archived(thread)
        if scope == .archived {
            guard archived else { return false }
        } else if trimmed.isEmpty && archived {
            return false
        }
        if scope == .needsYou && !thread.status.isNeedsInput { return false }
        if scope == .working && !thread.status.isRunning { return false }
        guard !trimmed.isEmpty else { return true }
        let title = prefs.title(thread)
        return title.localizedCaseInsensitiveContains(trimmed)
            || thread.worker?.title.localizedCaseInsensitiveContains(trimmed) == true
            || thread.projectName.localizedCaseInsensitiveContains(trimmed)
            || (machine.name?.localizedCaseInsensitiveContains(trimmed) ?? false)
            || (sourceName?.localizedCaseInsensitiveContains(trimmed) ?? false)
    }

    private func insert(_ entry: UnifiedThread, into byThreadId: inout [String: UnifiedThread]) {
        if let existing = byThreadId[entry.thread.id] {
            if entry.machineOnline != existing.machineOnline {
                if entry.machineOnline { byThreadId[entry.thread.id] = entry }
            } else if entry.thread.updatedAt > existing.thread.updatedAt {
                byThreadId[entry.thread.id] = entry
            }
        } else {
            byThreadId[entry.thread.id] = entry
        }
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
