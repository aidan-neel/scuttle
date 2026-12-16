import Foundation
import ScuttleCore

enum UsageMetric: String, CaseIterable {
    case tokens = "Tokens"
    case cost = "Cost"
    case time = "Time"

    func value(_ turn: ThreadTurn) -> Double? {
        switch self {
        case .tokens: turn.usage.map {
            $0.inputTokens + $0.outputTokens + ($0.cacheReadTokens ?? 0) + ($0.cacheCreationTokens ?? 0)
        }
        case .cost: turn.costUsd
        case .time: turn.durationMs
        }
    }

    func formatted(_ number: Double?, compact: Bool = false) -> String {
        guard let number else { return "—" }

        switch self {
        case .tokens:
            return compact ? formatCompactTokens(number) : number.formatted(.number.precision(.fractionLength(0)))
        case .cost:
            return number.formatted(.currency(code: "USD").precision(.fractionLength(number > 0 && number < 0.01 ? 4 : 2)))
        case .time:
            if number < 1000 { return "\(Int(number)) ms" }
            return WorkProgressView.formatElapsed(number)
        }
    }
}

struct ConversationUsage {
    let turns: [ThreadTurn]

    var metrics: [UsageMetric] {
        UsageMetric.allCases.filter { metric in turns.contains { metric.value($0) != nil } }
    }

    func total(_ metric: UsageMetric) -> Double? {
        let values = turns.compactMap(metric.value)
        return values.isEmpty ? nil : values.reduce(0, +)
    }

    func measured(_ metric: UsageMetric) -> Int {
        turns.count { metric.value($0) != nil }
    }
}

enum UsagePlot {
    static func index(x: CGFloat, width: CGFloat, count: Int, scrubbing: Bool = false) -> Int? {
        guard count > 0, width > 0 else { return nil }
        guard scrubbing || (0...width).contains(x) else { return nil }

        let fraction = min(1, max(0, x / width))
        return min(count - 1, Int(fraction * CGFloat(count)))
    }
}
