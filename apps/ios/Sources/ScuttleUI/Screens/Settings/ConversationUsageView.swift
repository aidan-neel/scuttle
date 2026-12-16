import ScuttleCore
import SwiftUI

struct ConversationUsageView: View {
    let name: String
    let report: ConversationUsage

    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var choice: UsageMetric?
    @State private var selected: Int?
    @State private var page = 0

    private let pageSize = 30
    private var metric: UsageMetric { choice ?? report.metrics.first ?? .tokens }

    var body: some View {
        SheetScaffold(title: "Usage", subtitle: name) {
            VStack(alignment: .leading, spacing: 18) {
                if report.metrics.isEmpty {
                    Text("No usage reported for this conversation yet.")
                        .font(.geist(.subheadline)).foregroundStyle(palette.fgMuted)
                } else {
                    graph
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(palette.fg)
        }
    }

    @ViewBuilder private var graph: some View {
        let all = report.turns
        let end = max(0, all.count - page * pageSize)
        let start = max(0, end - pageSize)
        let columns = (start..<end).map { index in
            let turn = all[index]
            return UsageColumn(id: turn.id, label: "Turn \(index + 1)", value: metric.value(turn),
                               slices: metric == .tokens ? parts(turn) : [])
        }
        let measured = report.measured(metric)
        let count = all.count == 1 ? "1 turn" : "\(all.count) turns"
        let caption = measured == all.count ? count : "\(count) · \(all.count - measured) missing \(metric.rawValue.lowercased())"

        UsageGraph(columns: columns, metrics: report.metrics, total: report.total(metric),
                   caption: caption,
                   metric: Binding(get: { metric }, set: { choice = $0 }), selected: $selected)
            .id(page)

        if all.count > pageSize {
            HStack {
                pageButton("Earlier", offset: 1, enabled: start > 0)
                Spacer()
                Text("\(start + 1)–\(end) of \(all.count)").foregroundStyle(palette.fgSubtle)
                Spacer()
                pageButton("Later", offset: -1, enabled: page > 0)
            }
            .buttonStyle(PressableStyle()).font(.geist(.subheadline))
        }

        if let selected, columns.indices.contains(selected) {
            turnDetail(all[start + selected])
        } else {
            let others = report.metrics.filter { $0 != metric }
            if !others.isEmpty || metric == .tokens {
                GroupedSection(title: "Breakdown") {
                    ForEach(Array(others.enumerated()), id: \.element) { idx, other in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        HStack {
                            Text(other.rawValue).foregroundStyle(palette.fgMuted)
                            Spacer()
                            Text(other.formatted(report.total(other))).monospacedDigit()
                        }
                        .font(.geist(.subheadline))
                        .padding(.horizontal, 14).padding(.vertical, 12)
                    }
                    if metric == .tokens {
                        if !others.isEmpty { Hairline(leadingInset: 14) }
                        TokenSplit(parts: totals)
                            .padding(.horizontal, 14).padding(.vertical, 12)
                    }
                }
            }
            let models = Dictionary(grouping: all, by: \.modelSelection.model)
            if models.count > 1 {
                GroupedSection(title: "By model") {
                    ForEach(Array(models.keys.sorted().enumerated()), id: \.element) { idx, name in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        let usage = ConversationUsage(turns: models[name] ?? [])
                        HStack {
                            Text(name).lineLimit(2)
                            Spacer()
                            Text(metric.formatted(usage.total(metric), compact: true)).monospacedDigit()
                        }
                        .font(.geist(.subheadline))
                        .padding(.horizontal, 14).padding(.vertical, 12)
                    }
                }
            }
        }
    }

    private func pageButton(_ title: String, offset: Int, enabled: Bool) -> some View {
        Button {
            withAnimation(reduced ? nil : .easeInOut(duration: 0.2)) {
                page += offset
                selected = nil
            }
        } label: {
            Text(title)
                .foregroundStyle(enabled ? palette.fg : palette.fgFaint)
                .frame(minWidth: 48, minHeight: 44)
                .contentShape(Rectangle())
        }
        .disabled(!enabled)
    }

    private func turnDetail(_ turn: ThreadTurn) -> some View {
        GroupedSection(title: "Selected turn") {
            VStack(alignment: .leading, spacing: 10) {
                Text(turn.userMessage).font(.geist(.body)).lineLimit(2)
                HStack {
                    ProviderBrandMark(kind: turn.modelSelection.providerKind, size: 17)
                    Text(turn.modelSelection.displayName).lineLimit(1)
                    Spacer()
                    if let duration = turn.durationMs { Text(UsageMetric.time.formatted(duration)) }
                    if let cost = turn.costUsd { Text(UsageMetric.cost.formatted(cost)) }
                }
                .font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
                if metric.value(turn) == nil {
                    Text("This turn didn’t report \(metric.rawValue.lowercased()).")
                        .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                }
                if turn.usage != nil { TokenSplit(parts: parts(turn)) }
                if !turn.activities.isEmpty || !turn.thinkingText.isEmpty {
                    WorkProgressView(turn: turn, thinkingText: turn.thinkingText, running: turn.status == "running",
                                     bot: false, replied: true, history: true)
                        .id(turn.id)
                }
            }
            .padding(14)
        }
    }

    private func parts(_ turn: ThreadTurn) -> [UsageSlice] {
        guard let usage = turn.usage else { return [] }
        return palette.tokenSlices(input: usage.inputTokens, output: usage.outputTokens,
                                   read: usage.cacheReadTokens ?? 0, write: usage.cacheCreationTokens ?? 0)
    }

    private var totals: [UsageSlice] {
        let values = report.turns.compactMap(\.usage)
        return palette.tokenSlices(
            input: values.reduce(0) { $0 + $1.inputTokens },
            output: values.reduce(0) { $0 + $1.outputTokens },
            read: values.reduce(0) { $0 + ($1.cacheReadTokens ?? 0) },
            write: values.reduce(0) { $0 + ($1.cacheCreationTokens ?? 0) })
    }
}
