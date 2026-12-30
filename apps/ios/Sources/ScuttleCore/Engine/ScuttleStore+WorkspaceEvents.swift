import Foundation

extension ScuttleStore {
    func applyEventToWorkspace(envId: String, event: ServerPushEvent) {
        if case .threadLive(let live) = event {
            guard connections[envId]?.workspace != nil else { return }
            if liveOverrides[envId]?[live.threadId] == live { return }
            liveOverrides[envId, default: [:]][live.threadId] = live
            if let index = cachedThreadIndex, index.envId == envId {
                index.applyLiveUpdate(live)
            }
            liveVersion &+= 1
            return
        }

        guard var conn = connections[envId], let ws = conn.workspace else { return }
        var projects = ws.projects
        var threads = ws.threads
        var providers = ws.providers
        var agents = ws.agents
        var issues = ws.issues ?? []
        var modelTiers = ws.modelTiers
        var delegations = ws.delegations ?? []
        var questions = ws.delegationQuestions ?? []
        var threadsChanged = false
        var changed = false

        switch event {
        case .projectUpserted(let project):
            upsert(&projects, project)
            changed = true
        case .projectDeleted(let id):
            projects.removeAll { $0.id == id }
            changed = true
        case .threadUpserted(let thread):
            if threads.first(where: { $0.id == thread.id })?.environment != thread.environment,
               let index = agents.firstIndex(where: { $0.threadId == thread.id }) {
                agents[index].environment = thread.environment
                changed = true
            }
            upsert(&threads, thread, prepend: true)
            threadsChanged = true
            changed = true
        case .threadDeleted(let id):
            threads.removeAll { $0.id == id }
            conn.workers.removeAll { $0.childThreadId == id }
            delegations.removeAll { $0.parentThreadId == id || $0.childThreadId == id }
            questions.removeAll { $0.parentThreadId == id || $0.childThreadId == id }
            threadsChanged = true
            changed = true
        case .providerUpdated(let provider):
            upsert(&providers, provider)
            changed = true
        case .modelTiersUpdated(let tiers):
            modelTiers = tiers
            changed = true
        case .agentUpserted(let agent):
            upsert(&agents, agent)
            changed = true
        case .agentDeleted(let id):
            agents.removeAll { $0.id == id }
            changed = true
        case .issueUpserted(let issue):
            upsert(&issues, issue)
            changed = true
        case .issueDeleted(let id):
            issues.removeAll { $0.id == id }
            changed = true
        case .turnUpserted(let turn):
            if applyTurnStatusToWorkspace(turn, threads: &threads) {
                threadsChanged = true
                changed = true
            }
        case .turnDelta(let delta):
            if let index = threads.firstIndex(where: { $0.id == delta.threadId }),
               threads[index].status == .idle {
                threads[index].status = .running(startedAt: "", phase: "working")
                threadsChanged = true
                changed = true
            }
        case .approvalUpdated(let approval):
            if applyApprovalStatusToWorkspace(approval, envId: envId, threads: &threads) {
                threadsChanged = true
                changed = true
            }
        case .delegationUpserted(let delegation):
            let previous = delegations.first { $0.id == delegation.id }
            upsert(&delegations, delegation)
            let link = WorkerLink(
                childThreadId: delegation.childThreadId, key: delegation.key,
                title: delegation.title, status: delegation.status)
            upsert(&conn.workers, link, prepend: true)
            applyDelegationChange(
                from: previous, to: delegation, agents: &agents, threads: threads)
            changed = true
        case .delegationQuestionUpserted(let question):
            upsert(&questions, question)
            changed = true
        default:
            return
        }

        conn.workspace = WorkspaceSnapshot(
            projects: projects,
            threads: threads,
            providers: providers,
            agents: agents,
            issues: issues,
            skills: ws.skills,
            skillSettings: ws.skillSettings,
            modelTiers: modelTiers,
            live: ws.live,
            globalAgentContext: ws.globalAgentContext,
            delegations: delegations,
            delegationQuestions: questions
        )
        if threadsChanged {
            updateWorkspaceCounts(&conn)
        }
        setConnection(conn, for: envId, invalidatesThreads: changed)
    }

    func applyTurnDeltasToWorkspace(_ batch: [CoalescedTurnDelta]) {
        var threadIdsByEnv: [String: Set<String>] = [:]
        for delta in batch {
            guard let envId = delta.environmentId ?? activeEnvironmentId else { continue }
            threadIdsByEnv[envId, default: []].insert(delta.threadId)
        }
        for (envId, threadIds) in threadIdsByEnv {
            guard var conn = connections[envId], let ws = conn.workspace else { continue }
            var threads = ws.threads
            var changed = false
            for index in threads.indices {
                guard threadIds.contains(threads[index].id), threads[index].status == .idle else {
                    continue
                }
                threads[index].status = .running(startedAt: "", phase: "working")
                changed = true
            }
            guard changed else { continue }
            conn.workspace = WorkspaceSnapshot(
                projects: ws.projects, threads: threads, providers: ws.providers, agents: ws.agents,
                issues: ws.issues, skills: ws.skills, skillSettings: ws.skillSettings,
                modelTiers: ws.modelTiers, live: ws.live, globalAgentContext: ws.globalAgentContext,
                delegations: ws.delegations, delegationQuestions: ws.delegationQuestions
            )
            updateWorkspaceCounts(&conn)
            setConnection(conn, for: envId, invalidatesThreads: true)
        }
    }

    private func applyTurnStatusToWorkspace(_ turn: ThreadTurn, threads: inout [ThreadItem]) -> Bool {
        guard let index = threads.firstIndex(where: { $0.id == turn.threadId }) else { return false }
        var thread = threads[index]
        let previous = thread.status

        if let pending = turn.approvals.first(where: \.isPending) {
            thread.status = .needsInput(approvalId: pending.id)
        } else if turn.status == "running" {
            if !thread.status.isRunning {
                thread.status = .running(startedAt: turn.startedAt, phase: "working")
            }
        } else {
            let turns = threadDetails[turn.threadId]?.detail?.turns ?? []
            let otherRunning = turns.contains { $0.id != turn.id && $0.status == "running" }
            let questionOpen = turns.contains { other in
                other.id != turn.id && other.approvals.contains { $0.isPending && $0.kind == "question" }
            }
            if !otherRunning {
                if let error = turn.error, !error.isEmpty {
                    thread.status = .error(message: error)
                } else if thread.status.isRunning || (thread.status.isNeedsInput && !questionOpen) {
                    thread.status = .idle
                }
            }
        }

        guard thread.status != previous else { return false }
        threads[index] = thread
        return true
    }

    private func applyApprovalStatusToWorkspace(
        _ approval: PendingApproval,
        envId: String,
        threads: inout [ThreadItem]
    ) -> Bool {
        guard let index = threads.firstIndex(where: { $0.id == approval.threadId }) else { return false }
        var thread = threads[index]
        let previous = thread.status

        if approval.isPending {
            thread.status = .needsInput(approvalId: approval.id)
        } else if case .needsInput(let pendingId) = thread.status, pendingId == approval.id {
            if envId == activeEnvironmentId, let detail = threadDetails[approval.threadId]?.detail {
                if let pending = detail.turns.lazy.flatMap(\.approvals).first(where: {
                    $0.id != approval.id && $0.isPending
                }) {
                    thread.status = .needsInput(approvalId: pending.id)
                } else if let last = detail.turns.last, last.status == "running" {
                    thread.status = .running(startedAt: last.startedAt, phase: "working")
                } else {
                    thread.status = .idle
                }
            } else {
                thread.status = .idle
            }
        }

        guard thread.status != previous else { return false }
        threads[index] = thread
        return true
    }

    private func applyDelegationChange(
        from previous: AgentDelegationItem?,
        to delegation: AgentDelegationItem,
        agents: inout [AgentItem],
        threads: [ThreadItem]
    ) {
        let wasActive = previous?.isActive ?? false
        let isActive = delegation.isActive
        guard wasActive != isActive else { return }
        let delta = isActive ? 1 : -1

        let targetId = delegation.agentId ?? previous?.agentId
        let targetParent = delegation.parentThreadId
        let index = agents.firstIndex { agent in
            if let targetId, agent.id == targetId { return true }
            return agent.threadId == targetParent
        }
        guard let index else { return }

        let count = max(0, (agents[index].activeDelegationCount ?? 0) + delta)
        agents[index].activeDelegationCount = count > 0 ? count : nil

        if count > 0 {
            agents[index].status = "working"
        } else if agents[index].status == "working" {
            let primaryRunning = agents[index].threadId.flatMap { id in
                threads.first { $0.id == id }?.status.isRunning
            } ?? false
            if !primaryRunning {
                agents[index].status = nil
            }
        }
    }
}
