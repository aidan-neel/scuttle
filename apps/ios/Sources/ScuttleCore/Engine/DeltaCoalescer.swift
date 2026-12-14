import Foundation

public struct CoalescedTurnDelta: Sendable, Equatable {
    public let environmentId: String?
    public let threadId: String
    public let turnId: String
    public let assistantDelta: String
    public let thinkingDelta: String

    public init(
        environmentId: String? = nil,
        threadId: String,
        turnId: String,
        assistantDelta: String,
        thinkingDelta: String
    ) {
        self.environmentId = environmentId
        self.threadId = threadId
        self.turnId = turnId
        self.assistantDelta = assistantDelta
        self.thinkingDelta = thinkingDelta
    }
}

public actor DeltaCoalescer {
    public typealias FlushHandler = @Sendable ([CoalescedTurnDelta], Double) async -> Void

    private struct BucketKey: Hashable {
        let environmentId: String?
        let threadId: String
        let turnId: String
    }

    private struct Bucket {
        var assistant: String = ""
        var thinking: String = ""
    }

    private let frameBudgetMs: Int
    private let onFlush: FlushHandler
    private var buckets: [BucketKey: Bucket] = [:]
    private var scheduledTask: Task<Void, Never>?

    public init(frameBudgetMs: Int = 16, onFlush: @escaping FlushHandler) {
        self.frameBudgetMs = frameBudgetMs
        self.onFlush = onFlush
    }

    public func push(_ event: TurnDeltaEvent, environmentId: String? = nil) {
        guard !event.delta.isEmpty else { return }
        let key = BucketKey(environmentId: environmentId, threadId: event.threadId, turnId: event.turnId)
        if event.channel == "assistant" {
            buckets[key, default: Bucket()].assistant.append(event.delta)
        } else {
            buckets[key, default: Bucket()].thinking.append(event.delta)
        }

        if scheduledTask == nil {
            let budget = frameBudgetMs
            scheduledTask = Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(budget))
                await self?.flush()
            }
        }
    }

    public func flush() async {
        scheduledTask?.cancel()
        scheduledTask = nil
        guard !buckets.isEmpty else { return }

        let clock = ContinuousClock()
        let started = clock.now
        var merged: [CoalescedTurnDelta] = []
        merged.reserveCapacity(buckets.count)

        for (key, bucket) in buckets {
            merged.append(
                CoalescedTurnDelta(
                    environmentId: key.environmentId,
                    threadId: key.threadId,
                    turnId: key.turnId,
                    assistantDelta: bucket.assistant,
                    thinkingDelta: bucket.thinking
                )
            )
        }
        buckets.removeAll(keepingCapacity: true)

        let elapsed = clock.now - started
        let ms = Double(elapsed.components.seconds) * 1000.0 + Double(elapsed.components.attoseconds) / 1e15
        await onFlush(merged, ms)
    }

    public func clearTurn(_ turnId: String) {
        buckets = buckets.filter { $0.key.turnId != turnId }
        if buckets.isEmpty {
            scheduledTask?.cancel()
            scheduledTask = nil
        }
    }

    public func clearThread(_ threadId: String) {
        buckets = buckets.filter { $0.key.threadId != threadId }
        if buckets.isEmpty {
            scheduledTask?.cancel()
            scheduledTask = nil
        }
    }

    public func clearAll() {
        scheduledTask?.cancel()
        scheduledTask = nil
        buckets.removeAll(keepingCapacity: true)
    }

    public func dispose() {
        scheduledTask?.cancel()
        scheduledTask = nil
        buckets.removeAll()
    }
}
