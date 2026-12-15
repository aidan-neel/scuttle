import ScuttleCore
import SwiftUI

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
                let entry = UnifiedBot(
                    envId: source.envId,
                    machineName: bot.environment?.name ?? source.name,
                    machineOnline: source.online,
                    bot: bot,
                    thread: thread
                )
                let archived = thread.map { prefs.archived($0) } ?? false
                if scope == .archived {
                    guard archived else { continue }
                } else if archived && (isFiltering || !isCurrent(entry)) {
                    continue
                }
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
                if let existing = byBotId[bot.id], !prefer(entry, over: existing) { continue }
                byBotId[bot.id] = entry
            }
        }
        return byBotId.values.filter { scope != .needsYou || $0.needsInput }.sorted { lhs, rhs in
            if !isFiltering, isCurrent(lhs) != isCurrent(rhs) { return isCurrent(lhs) }
            if (lhs.bot.pinned == true) != (rhs.bot.pinned == true) { return lhs.bot.pinned == true }
            let left = lhs.thread?.updatedAt ?? lhs.bot.updatedAt ?? ""
            let right = rhs.thread?.updatedAt ?? rhs.bot.updatedAt ?? ""
            return left == right ? lhs.bot.id < rhs.bot.id : left > right
        }
    }

    private func prefer(_ entry: UnifiedBot, over existing: UnifiedBot) -> Bool {
        if isCurrent(entry) != isCurrent(existing) { return isCurrent(entry) }
        if entry.machineOnline != existing.machineOnline { return entry.machineOnline }

        let entryStamp = entry.thread?.updatedAt ?? entry.bot.updatedAt ?? ""
        let existingStamp = existing.thread?.updatedAt ?? existing.bot.updatedAt ?? ""
        return entryStamp > existingStamp
    }

    var threads: [UnifiedThread] {
        let trimmed = trimmedQuery
        let allBotThreadIds = Set(connectedWorkspaces.flatMap { $0.workspace.agents.compactMap(\.threadId) })
        var byThreadId: [String: UnifiedThread] = [:]

        for source in connectedWorkspaces {
            for thread in source.workspace.threads {
                if allBotThreadIds.contains(thread.id) || (thread.isWorker && !isFiltering) { continue }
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
                    if entry.machineOnline != existing.machineOnline ? entry.machineOnline : entry.thread.updatedAt > existing.thread.updatedAt {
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

    private var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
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
}
