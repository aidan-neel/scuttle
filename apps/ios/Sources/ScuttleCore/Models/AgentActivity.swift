import Foundation

public enum AgentActivityStatus: Sendable, Equatable {
    case needsInput(needsYou: Int)
    case working(activeDelegations: Int)
    case error
    case idle

    public var isNeedsInput: Bool {
        if case .needsInput = self { return true }
        return false
    }

    public var isWorking: Bool {
        if case .working = self { return true }
        return false
    }
}

public enum AgentActivityResolver {
    public static func resolve(
        agent: AgentItem,
        primaryThread: ThreadItem?,
        threads: [ThreadItem] = [],
        delegations: [AgentDelegationItem] = [],
        questions: [AgentDelegationQuestionItem] = [],
        live: ThreadLive? = nil
    ) -> AgentActivityStatus {
        let agentDelegations = delegations.filter { belongs($0, to: agent) }
        let delegationIds = Set(agentDelegations.map(\.id))
        let childThreads = childThreads(for: agent, threads: threads, delegations: agentDelegations)

        var needingThreadIds = Set<String>()
        if agent.needsAttention == true {
            needingThreadIds.insert("agent:\(agent.id)")
        }
        if primaryThread?.status.isNeedsInput == true {
            needingThreadIds.insert(primaryThread?.id ?? agent.threadId ?? "primary:\(agent.id)")
        }
        for thread in childThreads where thread.status.isNeedsInput {
            needingThreadIds.insert(thread.id)
        }
        for question in questions where question.isPending && belongs(
            question, to: agent, delegationIds: delegationIds) {
            needingThreadIds.insert(question.childThreadId.isEmpty ? question.id : question.childThreadId)
        }
        if !needingThreadIds.isEmpty {
            return .needsInput(needsYou: needingThreadIds.count)
        }

        let activeDelegations = agentDelegations.filter(\.isActive)
        let runningChildThreads = childThreads.filter { $0.status.isRunning }
        let primaryRunning = primaryThread?.status.isRunning == true
        let liveActive = live?.isActive == true
        let agentWorking = agent.status == "working"
            || (agent.activeWorkers ?? 0) > 0
            || (agent.activeDelegationCount ?? 0) > 0

        if agentWorking || primaryRunning || liveActive
            || !activeDelegations.isEmpty || !runningChildThreads.isEmpty
        {
            let workers = max(
                max(agent.activeWorkers ?? 0, agent.activeDelegationCount ?? 0),
                max(activeDelegations.count, runningChildThreads.count)
            )
            return .working(activeDelegations: workers)
        }

        if let primaryThread, case .error = primaryThread.status {
            return .error
        }
        return .idle
    }

    private static func belongs(_ delegation: AgentDelegationItem, to agent: AgentItem) -> Bool {
        if let agentId = delegation.agentId, agentId == agent.id { return true }
        if let threadId = agent.threadId, delegation.parentThreadId == threadId { return true }
        return false
    }

    private static func belongs(
        _ question: AgentDelegationQuestionItem,
        to agent: AgentItem,
        delegationIds: Set<String>
    ) -> Bool {
        if let agentId = question.agentId, agentId == agent.id { return true }
        if let threadId = agent.threadId, question.parentThreadId == threadId { return true }
        return delegationIds.contains(question.delegationId)
    }

    private static func childThreads(
        for agent: AgentItem,
        threads: [ThreadItem],
        delegations: [AgentDelegationItem]
    ) -> [ThreadItem] {
        let parentThreadId = agent.threadId
        let childIds = Set(delegations.map(\.childThreadId))
        var seen = Set<String>()
        var result: [ThreadItem] = []
        for thread in threads where !seen.contains(thread.id) {
            let isChild = (parentThreadId != nil && thread.worker?.parentThreadId == parentThreadId)
                || childIds.contains(thread.id)
            if isChild {
                seen.insert(thread.id)
                result.append(thread)
            }
        }
        return result
    }
}
