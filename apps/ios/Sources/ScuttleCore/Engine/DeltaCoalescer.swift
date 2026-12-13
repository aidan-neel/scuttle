import Foundation

public struct CoalescedTurnDelta: Sendable, Equatable {
    public let threadId: String
    public let turnId: String
    public let assistantDelta: String
    public let thinkingDelta: String
}

public actor DeltaCoalescer {
    public typealias FlushHandler = @Sendable ([CoalescedTurnDelta], Double) async -> Void

    private struct Bucket {
        let threadId: String
        let turnId: String
        var assistant: [String] = []
        var thinking: [String] = []
    }

    private let frameBudgetMs: Int
    private let onFlush: FlushHandler
    private var buckets: [String: Bucket] = [:]
    private var scheduledTask: Task<Void, Never>?

    public init(frameBudgetMs: Int = 16, onFlush: @escaping FlushHandler) {
        self.frameBudgetMs = frameBudgetMs
        self.onFlush = onFlush
    }

    public func push(_ event: TurnDeltaEvent) {
        guard !event.delta.isEmpty else { return }
        let key = "\(event.threadId):\(event.turnId)"
        var bucket = buckets[key] ?? Bucket(threadId: event.threadId, turnId: event.turnId)
        if event.channel == "assistant" {
            bucket.assistant.append(event.delta)
        } else {
            bucket.thinking.append(event.delta)
        }
        buckets[key] = bucket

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

        for bucket in buckets.values {
            merged.append(
                CoalescedTurnDelta(
                    threadId: bucket.threadId,
                    turnId: bucket.turnId,
                    assistantDelta: bucket.assistant.isEmpty ? "" : bucket.assistant.joined(),
                    thinkingDelta: bucket.thinking.isEmpty ? "" : bucket.thinking.joined()
                )
            )
        }
        buckets.removeAll(keepingCapacity: true)

        let elapsed = clock.now - started
        let ms = Double(elapsed.components.seconds) * 1000.0 + Double(elapsed.components.attoseconds) / 1e15
        await onFlush(merged, ms)
    }

    public func clearThread(_ threadId: String) {
        let prefix = "\(threadId):"
        buckets = buckets.filter { !$0.key.hasPrefix(prefix) }
        if buckets.isEmpty {
            scheduledTask?.cancel()
            scheduledTask = nil
        }
    }

    public func dispose() {
        scheduledTask?.cancel()
        scheduledTask = nil
        buckets.removeAll()
    }
}
