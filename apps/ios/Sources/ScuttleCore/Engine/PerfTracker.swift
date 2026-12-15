import Foundation
import os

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

public final class PerfTracker: Sendable {
    private static let capacity = 120
    private static let nonUIMetrics: Set<String> = [
        "cache.hydrate",
        "ws.deltaBatch",
        "auth.login",
        "auth.signup",
        "env.directConnect",
        "thread.create",
    ]

    private struct State {
        var ring: [PerfMetricSample?] = Array(repeating: nil, count: PerfTracker.capacity)
        var writeIndex = 0
        var count = 0
        var nextId = 1

        var lastInteractionMs: Double?
        var envSwitchMs: Double?
        var threadSwitchMs: Double?
        var cacheHydrationMs: Double?
        var wsDeltaBatchMs: Double?
        var cacheHits = 0
        var cacheTotal = 0
        var activeWsConnections = 0
        var cachedSnapshot: PerfHudSnapshot?
    }

    private let state = OSAllocatedUnfairLock(initialState: State())

    public init() {}

    public func record(_ name: String, durationMs: Double) {
        let safe = (durationMs.isFinite && durationMs >= 0) ? (durationMs * 100).rounded() / 100 : 0
        let now = Date()
        state.withLock { s in
            let sample = PerfMetricSample(id: s.nextId, name: name, durationMs: safe, timestamp: now)
            s.nextId += 1
            s.ring[s.writeIndex] = sample
            s.writeIndex = (s.writeIndex + 1) % Self.capacity
            if s.count < Self.capacity { s.count += 1 }

            switch name {
            case "env.switch":
                s.envSwitchMs = safe
                s.lastInteractionMs = safe
            case "thread.switch":
                s.threadSwitchMs = safe
                s.lastInteractionMs = safe
            case "cache.hydrate":
                s.cacheHydrationMs = safe
            case "ws.deltaBatch":
                s.wsDeltaBatchMs = safe
            default:
                if !Self.nonUIMetrics.contains(name) {
                    s.lastInteractionMs = safe
                }
            }
            s.cachedSnapshot = nil
        }
    }

    public func recordCacheAccess(hit: Bool) {
        state.withLock { s in
            s.cacheTotal += 1
            if hit { s.cacheHits += 1 }
            s.cachedSnapshot = nil
        }
    }

    public func setActiveWsConnections(_ count: Int) {
        state.withLock { s in
            let clamped = max(0, count)
            if clamped == s.activeWsConnections { return }
            s.activeWsConnections = clamped
            s.cachedSnapshot = nil
        }
    }

    public func snapshot() -> PerfHudSnapshot {
        state.withLock { s in
            if let cached = s.cachedSnapshot { return cached }

            var uiValues: [Double] = []
            uiValues.reserveCapacity(s.count)
            var recent: [PerfMetricSample] = []
            recent.reserveCapacity(min(20, s.count))
            let start = s.count == Self.capacity ? s.writeIndex : 0
            let recentStart = max(0, s.count - 20)

            for i in 0..<s.count {
                guard let sample = s.ring[(start + i) % Self.capacity] else { continue }
                if !Self.nonUIMetrics.contains(sample.name) {
                    uiValues.append(sample.durationMs)
                }
                if i >= recentStart {
                    recent.append(sample)
                }
            }

            uiValues.sort()

            let hitRate = s.cacheTotal == 0 ? 1.0 : ((Double(s.cacheHits) / Double(s.cacheTotal)) * 100).rounded() / 100
            let snap = PerfHudSnapshot(
                lastInteractionMs: s.lastInteractionMs,
                p50InteractionMs: Self.percentile(uiValues, 0.50),
                p95InteractionMs: Self.percentile(uiValues, 0.95),
                envSwitchMs: s.envSwitchMs,
                threadSwitchMs: s.threadSwitchMs,
                cacheHydrationMs: s.cacheHydrationMs,
                wsDeltaBatchMs: s.wsDeltaBatchMs,
                cacheHitRate: hitRate,
                activeWsConnections: s.activeWsConnections,
                recentSamples: recent
            )
            s.cachedSnapshot = snap
            return snap
        }
    }

    public func reset() {
        state.withLock { s in
            s = State()
        }
    }

    private static func percentile(_ sorted: [Double], _ ratio: Double) -> Double? {
        guard !sorted.isEmpty else { return nil }
        let idx = min(sorted.count - 1, max(0, Int(ceil(Double(sorted.count) * ratio)) - 1))
        return sorted[idx]
    }
}

public enum Formatting {
    private final class FallbackFormatters: @unchecked Sendable {
        let fractional: ISO8601DateFormatter
        let whole: ISO8601DateFormatter

        init() {
            let f = ISO8601DateFormatter()
            f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            self.fractional = f
            self.whole = ISO8601DateFormatter()
        }
    }

    private static let fallbackLock = OSAllocatedUnfairLock(initialState: FallbackFormatters())
    private static let isoStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

    public static func iso8601String(from date: Date = Date()) -> String {
        isoStyle.format(date)
    }

    public static func parseISO8601(_ iso: String) -> Date? {
        if let fast = parseFastUTCISO8601(iso) {
            return fast
        }
        return fallbackLock.withLock { formatters in
            formatters.fractional.date(from: iso) ?? formatters.whole.date(from: iso)
        }
    }

    public static func relativeTime(_ iso: String?, now: Date = Date()) -> String {
        guard let iso, !iso.isEmpty, let date = parseISO8601(iso) else { return "—" }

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

    private static func parseFastUTCISO8601(_ iso: String) -> Date? {
        iso.utf8.withContiguousStorageIfAvailable { buf -> Date? in
            let n = buf.count
            guard n >= 20, buf[n - 1] == 0x5A else { return nil }
            guard buf[4] == 0x2D, buf[7] == 0x2D,
                  (buf[10] == 0x54 || buf[10] == 0x74),
                  buf[13] == 0x3A, buf[16] == 0x3A
            else { return nil }

            guard let year = parseDigits(buf, start: 0, count: 4),
                  let month = parseDigits(buf, start: 5, count: 2),
                  let day = parseDigits(buf, start: 8, count: 2),
                  let hour = parseDigits(buf, start: 11, count: 2),
                  let minute = parseDigits(buf, start: 14, count: 2),
                  let second = parseDigits(buf, start: 17, count: 2)
            else { return nil }

            guard month >= 1, month <= 12,
                  day >= 1, day <= daysInMonth(year: year, month: month),
                  hour <= 23, minute <= 59, second <= 59
            else { return nil }

            var fracSeconds = 0.0
            if n > 20 {
                guard buf[19] == 0x2E, n > 21 else { return nil }
                var scale = 0.1
                for i in 20..<(n - 1) {
                    let b = buf[i]
                    guard b >= 0x30, b <= 0x39 else { return nil }
                    fracSeconds += Double(b - 0x30) * scale
                    scale *= 0.1
                }
            }

            let days = daysFromCivil(year: year, month: month, day: day)
            let seconds = Double(days) * 86_400.0 + Double(hour * 3600 + minute * 60 + second) + fracSeconds
            return Date(timeIntervalSince1970: seconds)
        } ?? nil
    }

    private static func parseDigits(_ buf: UnsafeBufferPointer<UInt8>, start: Int, count: Int) -> Int? {
        var value = 0
        for i in start..<(start + count) {
            let b = buf[i]
            guard b >= 0x30, b <= 0x39 else { return nil }
            value = value * 10 + Int(b - 0x30)
        }
        return value
    }

    private static func daysInMonth(year: Int, month: Int) -> Int {
        switch month {
        case 1, 3, 5, 7, 8, 10, 12: return 31
        case 4, 6, 9, 11: return 30
        case 2:
            let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
            return leap ? 29 : 28
        default:
            return 0
        }
    }

    private static func daysFromCivil(year: Int, month: Int, day: Int) -> Int {
        let y = year - (month <= 2 ? 1 : 0)
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }
}
