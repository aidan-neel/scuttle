import Foundation

extension ScuttleStore {
    func resetThreadRevisions() {
        environmentEpoch &+= 1
        openThreadId = nil
        threadDetailRevisions.removeAll()
        approvalRevisions.removeAll()
        inFlightThreadFetches.removeAll()
        pendingThreadEvents.removeAll()
        for key in threadDetails.keys where threadDetails[key]?.streaming != nil {
            threadDetails[key]?.streaming = nil
        }
        if let coalescer {
            Task { await coalescer.clearAll() }
        }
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
            if replaying, let idx = detail.turns.firstIndex(where: { $0.id == turn.id }) {
                detail.turns[idx] = ThreadDetailMerger.mergeTurn(fetched: detail.turns[idx], current: turn)
                ThreadDetailMerger.reconcileStatus(&detail)
            } else {
                if !detail.turns.contains(where: { $0.id == turn.id }),
                    let optIdx = detail.turns.firstIndex(where: {
                        $0.id.hasPrefix("optimistic-") && $0.userMessage == turn.userMessage
                    })
                {
                    detail.turns[optIdx] = turn
                } else {
                    upsert(&detail.turns, turn)
                }
                if turn.status == "running", !detail.thread.status.isRunning, !detail.thread.status.isNeedsInput {
                    detail.thread.status = .running(startedAt: turn.startedAt, phase: "working")
                } else if turn.status != "running",
                    detail.thread.status.isRunning || detail.thread.status.isNeedsInput,
                    !detail.turns.contains(where: { $0.status == "running" }),
                    !detail.turns.lazy.flatMap(\.approvals).contains(where: \.isPending)
                {
                    detail.thread.status = turn.error.map { .error(message: $0) } ?? .idle
                }
            }
            if state.streaming?.turnId == turn.id,
                detail.turns.first(where: { $0.id == turn.id })?.status != "running"
            {
                state.streaming = nil
            }
            state.detail = detail
            threadDetails[turn.threadId] = state
        case .threadUpserted(let thread):
            if !replaying { recordDetailEvent(thread.id, event: event) }
            guard var detail = threadDetails[thread.id]?.detail else { return }
            if replaying {
                guard thread.updatedAt >= detail.thread.updatedAt else { return }
                detail.thread = thread
                ThreadDetailMerger.reconcileStatus(&detail)
                threadDetails[thread.id]?.detail = detail
            } else {
                threadDetails[thread.id]?.detail?.thread = thread
            }
        case .turnActivity(let activity):
            if !replaying { recordDetailEvent(activity.threadId, event: event) }
            guard var detail = threadDetails[activity.threadId]?.detail,
                let index = detail.turns.lastIndex(where: { $0.id == activity.turnId })
            else { return }
            if replaying,
                let existing = detail.turns[index].activities.first(where: { $0.id == activity.id }),
                existing.status != "running", activity.status == "running"
            {
                return
            }
            upsert(&detail.turns[index].activities, activity)
            threadDetails[activity.threadId]?.detail = detail
        case .approvalUpdated(let approval):
            if !replaying {
                recordDetailEvent(approval.threadId, event: event)
                if !approval.isPending { approvalRevisions[approval.id, default: 0] += 1 }
            } else if approval.isPending,
                let turn = threadDetails[approval.threadId]?.detail?.turns.first(where: { $0.id == approval.turnId }),
                let existing = turn.approvals.first(where: { $0.id == approval.id }),
                !existing.isPending
            {
                return
            }
            applyApproval(approval, environmentId: environmentId ?? activeEnvironmentId)
        case .queueUpdated(let id, let turns):
            if !replaying { recordDetailEvent(id, event: event) }
            threadDetails[id]?.detail?.queuedTurns = turns
        case .environmentHandoff(let handoff):
            if !replaying { recordDetailEvent(handoff.threadId, event: event) }
            guard let detail = threadDetails[handoff.threadId]?.detail else { return }
            var handoffs = detail.environmentHandoffs ?? []
            upsert(&handoffs, handoff)
            threadDetails[handoff.threadId]?.detail?.environmentHandoffs = handoffs
        default:
            break
        }
    }

    private func recordDetailEvent(_ threadId: String, event: ServerPushEvent) {
        let rev = (threadDetailRevisions[threadId] ?? 0) + 1
        threadDetailRevisions[threadId] = rev
        guard (inFlightThreadFetches[threadId] ?? 0) > 0 else { return }
        if threadDetails[threadId]?.detail != nil {
            guard case .queueUpdated = event else { return }
        }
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
        let startEpoch = environmentEpoch
        let startRevision = threadDetailRevisions[threadId] ?? 0
        inFlightThreadFetches[threadId, default: 0] += 1
        defer {
            if environmentEpoch == startEpoch {
                let remaining = (inFlightThreadFetches[threadId] ?? 1) - 1
                if remaining <= 0 {
                    inFlightThreadFetches.removeValue(forKey: threadId)
                    pendingThreadEvents.removeValue(forKey: threadId)
                } else {
                    inFlightThreadFetches[threadId] = remaining
                }
            }
        }

        var fresh = try await client.getThreadDetail(threadId: threadId)
        guard environmentEpoch == startEpoch, activeEnvironmentId == envId else { return }
        if isPrefetch, threadDetails[threadId]?.detail != nil { return }

        let hadDetail = threadDetails[threadId]?.detail != nil
        if let current = threadDetails[threadId]?.detail, (threadDetailRevisions[threadId] ?? 0) != startRevision {
            fresh = ThreadDetailMerger.merge(fetched: fresh, current: current)
        }

        let existingStreaming = threadDetails[threadId]?.streaming
        threadDetails[threadId] = ThreadDetailState(
            detail: fresh, loading: false, error: nil, streaming: existingStreaming
        )

        if let queued = pendingThreadEvents[threadId] {
            for entry in queued where entry.rev > startRevision {
                if hadDetail {
                    guard case .queueUpdated = entry.event else { continue }
                }
                applyEventToThreadDetail(event: entry.event, environmentId: envId, replaying: true)
            }
        }

        guard var finalState = threadDetails[threadId], let finalDetail = finalState.detail else { return }
        if var current = finalState.streaming {
            let matching = finalDetail.turns.first { $0.id == current.turnId }
            let finished = matching.map { $0.status != "running" } ?? false
            let inactive = !finalDetail.thread.status.isRunning && !finalDetail.thread.status.isNeedsInput
            if finished || (inactive && !finalDetail.turns.contains { $0.status == "running" }) {
                finalState.streaming = nil
                threadDetails[threadId] = finalState
            } else if let matching, !current.seededFromDetail {
                current.assistantText = Self.reconcileStreamText(
                    server: matching.assistantMessage, streamed: current.assistantText)
                current.thinkingText = Self.reconcileStreamText(
                    server: matching.thinkingText, streamed: current.thinkingText)
                current.seededFromDetail = true
                finalState.streaming = current
                threadDetails[threadId] = finalState
            }
        }

        if let envId, !finalDetail.turns.contains(where: { $0.id.hasPrefix("optimistic-") }) {
            persistEncoded(finalDetail, forKey: "thread_\(envId)_\(threadId)")
        }
    }

    private static func reconcileStreamText(server: String, streamed: String) -> String {
        guard !server.isEmpty else { return streamed }
        if streamed.isEmpty || server.hasSuffix(streamed) { return server }
        if streamed.hasPrefix(server) { return streamed }
        return server + streamed
    }
}
