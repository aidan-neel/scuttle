import Foundation

public struct PerfMetricSample: Sendable, Equatable, Identifiable {
    public let id: Int
    public let name: String
    public let durationMs: Double
    public let timestamp: Date
}

public struct PerfHudSnapshot: Sendable, Equatable {
    public let lastInteractionMs: Double?
    public let p50InteractionMs: Double?
    public let p95InteractionMs: Double?
    public let envSwitchMs: Double?
    public let threadSwitchMs: Double?
    public let cacheHydrationMs: Double?
    public let wsDeltaBatchMs: Double?
    public let cacheHitRate: Double
    public let activeWsConnections: Int
    public let recentSamples: [PerfMetricSample]

    public static let empty = PerfHudSnapshot(
        lastInteractionMs: nil,
        p50InteractionMs: nil,
        p95InteractionMs: nil,
        envSwitchMs: nil,
        threadSwitchMs: nil,
        cacheHydrationMs: nil,
        wsDeltaBatchMs: nil,
        cacheHitRate: 1.0,
        activeWsConnections: 0,
        recentSamples: []
    )
}

public final class PerfTracker: @unchecked Sendable {
    private static let capacity = 120
    private static let nonUIMetrics: Set<String> = [
        "cache.hydrate",
        "ws.deltaBatch",
        "auth.login",
        "auth.signup",
        "env.directConnect",
        "thread.create",
    ]

    private let lock = NSLock()
    private var ring: [PerfMetricSample?] = Array(repeating: nil, count: capacity)
    private var writeIndex = 0
    private var count = 0
    private var nextId = 1

    private var lastInteractionMs: Double?
    private var envSwitchMs: Double?
    private var threadSwitchMs: Double?
    private var cacheHydrationMs: Double?
    private var wsDeltaBatchMs: Double?
    private var cacheHits = 0
    private var cacheTotal = 0
    private var activeWsConnections = 0
    private var cachedSnapshot: PerfHudSnapshot?

    public init() {}

    public func record(_ name: String, durationMs: Double) {
        lock.lock()
        defer { lock.unlock() }

        let safe = (durationMs.isFinite && durationMs >= 0) ? (durationMs * 100).rounded() / 100 : 0
        let sample = PerfMetricSample(id: nextId, name: name, durationMs: safe, timestamp: Date())
        nextId += 1
        ring[writeIndex] = sample
        writeIndex = (writeIndex + 1) % Self.capacity
        if count < Self.capacity { count += 1 }

        switch name {
        case "env.switch":
            envSwitchMs = safe
            lastInteractionMs = safe
        case "thread.switch":
            threadSwitchMs = safe
            lastInteractionMs = safe
        case "cache.hydrate":
            cacheHydrationMs = safe
        case "ws.deltaBatch":
            wsDeltaBatchMs = safe
        default:
            if !Self.nonUIMetrics.contains(name) {
                lastInteractionMs = safe
            }
        }
        cachedSnapshot = nil
    }

    public func recordCacheAccess(hit: Bool) {
        lock.lock()
        defer { lock.unlock() }
        cacheTotal += 1
        if hit { cacheHits += 1 }
        cachedSnapshot = nil
    }

    public func setActiveWsConnections(_ count: Int) {
        lock.lock()
        defer { lock.unlock() }
        let clamped = max(0, count)
        if clamped == activeWsConnections { return }
        activeWsConnections = clamped
        cachedSnapshot = nil
    }

    public func snapshot() -> PerfHudSnapshot {
        lock.lock()
        defer { lock.unlock() }

        if let cachedSnapshot { return cachedSnapshot }

        var uiValues: [Double] = []
        uiValues.reserveCapacity(count)
        var recent: [PerfMetricSample] = []
        let start = count == Self.capacity ? writeIndex : 0
        let recentStart = max(0, count - 20)

        for i in 0..<count {
            guard let sample = ring[(start + i) % Self.capacity] else { continue }
            if !Self.nonUIMetrics.contains(sample.name) {
                uiValues.append(sample.durationMs)
            }
            if i >= recentStart {
                recent.append(sample)
            }
        }

        uiValues.sort()

        let hitRate = cacheTotal == 0 ? 1.0 : ((Double(cacheHits) / Double(cacheTotal)) * 100).rounded() / 100
        let snap = PerfHudSnapshot(
            lastInteractionMs: lastInteractionMs,
            p50InteractionMs: percentile(uiValues, 0.50),
            p95InteractionMs: percentile(uiValues, 0.95),
            envSwitchMs: envSwitchMs,
            threadSwitchMs: threadSwitchMs,
            cacheHydrationMs: cacheHydrationMs,
            wsDeltaBatchMs: wsDeltaBatchMs,
            cacheHitRate: hitRate,
            activeWsConnections: activeWsConnections,
            recentSamples: recent
        )
        cachedSnapshot = snap
        return snap
    }

    public func reset() {
        lock.lock()
        defer { lock.unlock() }
        ring = Array(repeating: nil, count: Self.capacity)
        writeIndex = 0
        count = 0
        lastInteractionMs = nil
        envSwitchMs = nil
        threadSwitchMs = nil
        cacheHydrationMs = nil
        wsDeltaBatchMs = nil
        cacheHits = 0
        cacheTotal = 0
        activeWsConnections = 0
        cachedSnapshot = nil
    }

    private func percentile(_ sorted: [Double], _ ratio: Double) -> Double? {
        guard !sorted.isEmpty else { return nil }
        let idx = min(sorted.count - 1, max(0, Int(ceil(Double(sorted.count) * ratio)) - 1))
        return sorted[idx]
    }
}

public enum Formatting {
    public static func relativeTime(_ iso: String?, now: Date = Date()) -> String {
        guard let iso, !iso.isEmpty else { return "—" }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        guard let date else { return "—" }

        let diff = max(0, now.timeIntervalSince(date))
        if diff < 15 { return "now" }
        if diff < 60 { return "\(Int(diff))s" }
        if diff < 3600 { return "\(Int(diff / 60))m" }
        if diff < 86400 { return "\(Int(diff / 3600))h" }
        let days = Int(diff / 86400)
        if days < 30 { return "\(days)d" }
        return "\(days / 30)mo"
    }

    public static func latencyMs(_ ms: Double?) -> String {
        guard let ms, ms.isFinite else { return "—" }
        if ms < 1 { return "<1ms" }
        return "\(Int(ms.rounded()))ms"
    }
}
