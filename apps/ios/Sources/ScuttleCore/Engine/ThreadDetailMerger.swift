enum ThreadDetailMerger {
    static func merge(fetched: ThreadDetail, current: ThreadDetail) -> ThreadDetail {
        let turns = combine(fetched.turns, current.turns, matching: mergeTurn)
        var handoffs = fetched.environmentHandoffs
        if let live = current.environmentHandoffs {
            handoffs = combine(handoffs ?? [], live) { _, latest in latest }
        }
        var result = fetched
        result.turns = turns
        result.environmentHandoffs = handoffs

        if current.thread.updatedAt >= fetched.thread.updatedAt {
            result.thread = current.thread
        }
        reconcileStatus(&result, fallbackError: current.thread.status)
        return result
    }

    static func reconcileStatus(_ result: inout ThreadDetail, fallbackError: ThreadStatus? = nil) {
        if let pending = result.turns.lazy.flatMap(\.approvals).first(where: \.isPending) {
            result.thread.status = .needsInput(approvalId: pending.id)
        } else if let running = result.turns.last(where: { $0.status == "running" }) {
            if !result.thread.status.isRunning {
                result.thread.status = .running(startedAt: running.startedAt, phase: "working")
            }
        } else if result.thread.status.isRunning || result.thread.status.isNeedsInput {
            if case .error = fallbackError {
                result.thread.status = fallbackError!
            } else if let error = result.turns.last?.error {
                result.thread.status = .error(message: error)
            } else {
                result.thread.status = .idle
            }
        }
    }

    static func mergeTurn(fetched: ThreadTurn, current: ThreadTurn) -> ThreadTurn {
        let pickCurrent =
            (fetched.status == "running" && current.status != "running")
            || (fetched.status == "running" && current.status == "running"
                && current.assistantMessage.count > fetched.assistantMessage.count)
        var result = pickCurrent ? current : fetched
        result.activities = combine(fetched.activities, current.activities) { prior, latest in
            latest.status == "running" && prior.status != "running" ? prior : latest
        }

        let other = pickCurrent ? fetched : current
        for approval in other.approvals {
            if let index = result.approvals.firstIndex(where: { $0.id == approval.id }) {
                if result.approvals[index].isPending && !approval.isPending {
                    result.approvals[index] = approval
                }
            } else if !approval.isPending || approval.kind == "question" || result.status == "running" {
                result.approvals.append(approval)
            }
        }
        return result
    }

    private static func combine<Item: Identifiable>(
        _ fetched: [Item], _ current: [Item], matching: (Item, Item) -> Item
    ) -> [Item] {
        var result = fetched
        let indices = Dictionary(fetched.indices.map { (fetched[$0].id, $0) }, uniquingKeysWith: max)
        for item in current {
            if let index = indices[item.id] {
                result[index] = matching(fetched[index], item)
            } else {
                result.append(item)
            }
        }
        return result
    }
}
