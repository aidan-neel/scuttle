import Foundation

extension ScuttleStore {
    func resetThreadRevisions() {
        threadDetailRevisions.removeAll()
        approvalRevisions.removeAll()
        inFlightThreadFetches.removeAll()
        pendingThreadEvents.removeAll()
    }

    func applyEventToThreadDetail(
        event: ServerPushEvent,
        environmentId: String? = nil,
        replaying: Bool = false
    ) {
        switch event {
        case .turnUpserted(let turn):
            if !replaying {
                for approval in turn.approvals where !approval.isPending {
                    approvalRevisions[approval.id, default: 0] += 1
                }
                if turn.status != "running", let coalescer {
                    Task { await coalescer.clearTurn(turn.id) }
                }
                recordDetailEvent(turn.threadId, event: event)
            }
            guard var state = threadDetails[turn.threadId], var detail = state.detail else { return }
            upsert(&detail.turns, turn)
            if turn.status == "running", !detail.thread.status.isRunning, !detail.thread.status.isNeedsInput {
                detail.thread.status = .running(startedAt: turn.startedAt, phase: "working")
            } else if turn.status != "running",
                detail.thread.status.isRunning || detail.thread.status.isNeedsInput,
                !detail.turns.contains(where: { $0.status == "running" }),
                !detail.turns.lazy.flatMap(\.approvals).contains(where: \.isPending)
            {
                detail.thread.status = turn.error.map { .error(message: $0) } ?? .idle
            }
            if state.streaming?.turnId == turn.id && turn.status != "running" { state.streaming = nil }
            state.detail = detail
            threadDetails[turn.threadId] = state
        case .threadUpserted(let thread):
            if !replaying { recordDetailEvent(thread.id, event: event) }
            guard threadDetails[thread.id]?.detail != nil else { return }
            threadDetails[thread.id]?.detail?.thread = thread
        case .turnActivity(let activity):
            if !replaying { recordDetailEvent(activity.threadId, event: event) }
            guard var detail = threadDetails[activity.threadId]?.detail,
                let index = detail.turns.lastIndex(where: { $0.id == activity.turnId })
            else { return }
            upsert(&detail.turns[index].activities, activity)
            threadDetails[activity.threadId]?.detail = detail
        case .approvalUpdated(let approval):
            if !replaying {
                recordDetailEvent(approval.threadId, event: event)
                if !approval.isPending { approvalRevisions[approval.id, default: 0] += 1 }
            }
            applyApproval(approval, environmentId: environmentId ?? activeEnvironmentId)
        case .environmentHandoff(let handoff):
            if !replaying { recordDetailEvent(handoff.threadId, event: event) }
            guard let detail = threadDetails[handoff.threadId]?.detail else { return }
            var handoffs = detail.environmentHandoffs ?? []
            upsert(&handoffs, handoff)
            threadDetails[handoff.threadId]?.detail = ThreadDetail(
                thread: detail.thread, turns: detail.turns, environmentHandoffs: handoffs)
        default:
            break
        }
    }

    private func recordDetailEvent(_ threadId: String, event: ServerPushEvent) {
        let rev = (threadDetailRevisions[threadId] ?? 0) + 1
        threadDetailRevisions[threadId] = rev
        guard threadDetails[threadId]?.detail == nil, (inFlightThreadFetches[threadId] ?? 0) > 0 else { return }
        var queue = pendingThreadEvents[threadId] ?? []
        if queue.count >= 64 { queue.removeFirst() }
        queue.append((rev, event))
        pendingThreadEvents[threadId] = queue
    }

    func fetchAndApplyThreadDetail(
        threadId: String,
        envId: String?,
        client: EnvironmentClient,
        isPrefetch: Bool
    ) async throws {
        let startRevision = threadDetailRevisions[threadId] ?? 0
        inFlightThreadFetches[threadId, default: 0] += 1
        defer {
            let remaining = (inFlightThreadFetches[threadId] ?? 1) - 1
            if remaining <= 0 {
                inFlightThreadFetches.removeValue(forKey: threadId)
                pendingThreadEvents.removeValue(forKey: threadId)
            } else {
                inFlightThreadFetches[threadId] = remaining
            }
        }

        var fresh = try await client.getThreadDetail(threadId: threadId)
        guard activeEnvironmentId == envId else { return }
        if isPrefetch, threadDetails[threadId]?.detail != nil { return }

        let hadDetail = threadDetails[threadId]?.detail != nil
        if let current = threadDetails[threadId]?.detail, (threadDetailRevisions[threadId] ?? 0) != startRevision {
            fresh = ThreadDetailMerger.merge(fetched: fresh, current: current)
        }

        let existingStreaming = threadDetails[threadId]?.streaming
        threadDetails[threadId] = ThreadDetailState(
            detail: fresh, loading: false, error: nil, streaming: existingStreaming
        )

        if !hadDetail, let queued = pendingThreadEvents[threadId], !queued.isEmpty {
            for entry in queued where entry.rev > startRevision {
                applyEventToThreadDetail(event: entry.event, environmentId: envId, replaying: true)
            }
        }

        guard var finalState = threadDetails[threadId], let finalDetail = finalState.detail else { return }
        if let current = finalState.streaming {
            let matching = finalDetail.turns.first { $0.id == current.turnId }
            let finished = matching.map { $0.status != "running" } ?? false
            let inactive = !finalDetail.thread.status.isRunning && !finalDetail.thread.status.isNeedsInput
            if finished || (inactive && !finalDetail.turns.contains { $0.status == "running" }) {
                finalState.streaming = nil
                threadDetails[threadId] = finalState
            }
        }

        if let envId, !finalDetail.turns.contains(where: { $0.id.hasPrefix("optimistic-") }) {
            persistEncoded(finalDetail, forKey: "thread_\(envId)_\(threadId)")
        }
    }
}
