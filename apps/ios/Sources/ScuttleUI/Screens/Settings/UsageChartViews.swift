import Charts
import ScuttleCore
import SwiftUI

struct UsageSlice: Identifiable {
    let id: String
    let value: Double
    let color: Color
}

struct UsageColumn: Identifiable {
    let id: String
    let label: String
    let value: Double?
    var slices: [UsageSlice] = []
}

struct UsageGraph: View {
    let columns: [UsageColumn]
    let metrics: [UsageMetric]
    let total: Double?
    let caption: String
    @Binding var metric: UsageMetric
    @Binding var selected: Int?

    @Environment(\.palette) private var palette
    @Environment(\.hapticsEnabled) private var haptics
    @Environment(\.accessibilityReduceMotion) private var reduced

    @GestureState private var scrubbing = false

    private var point: UsageColumn? {
        guard let selected, columns.indices.contains(selected) else { return nil }
        return columns[selected]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                if metrics.count > 1 {
                    HStack(spacing: 2) {
                        ForEach(metrics, id: \.self) { item in
                            let active = metric == item
                            Button {
                                withAnimation(reduced ? nil : .smooth(duration: 0.24)) { metric = item }
                            } label: {
                                Text(item.rawValue).font(.geist(size: 13.5, weight: .medium))
                                    .foregroundStyle(active ? palette.fg : palette.fgSubtle)
                                    .padding(.horizontal, 11).frame(height: 28)
                                    .background(active ? palette.raised : .clear, in: Capsule())
                                    .overlay {
                                        if active {
                                            Capsule().strokeBorder(palette.edgeStrong, lineWidth: 1)
                                        }
                                    }
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(PressableStyle())
                            .accessibilityAddTraits(active ? .isSelected : [])
                        }
                    }
                    .padding(3)
                    .background(palette.recessed, in: Capsule())
                    .overlay {
                        Capsule().strokeBorder(palette.edge, lineWidth: 1)
                    }
                } else {
                    Text(metric.rawValue).font(.geist(.subheadline, weight: .medium))
                }
                Spacer()
                if point != nil {
                    Button { selected = nil } label: {
                        ScuttleIcon(.x, size: 15).frame(width: 32, height: 32)
                            .background(palette.chipFill, in: Circle())
                    }
                    .buttonStyle(PressableStyle()).accessibilityLabel("Clear selection")
                }
            }
            .frame(height: 34)

            VStack(alignment: .leading, spacing: 3) {
                Text(metric.formatted(point == nil ? total : point?.value))
                    .font(.geist(size: 35, weight: .medium).monospacedDigit())
                    .lineLimit(1).minimumScaleFactor(0.65)
                    .contentTransition(.numericText())
                Text(point?.label ?? caption)
                    .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).lineLimit(1)
            }
            .animation(reduced || scrubbing ? nil : .easeOut(duration: 0.16), value: selected)

            if !columns.isEmpty {
                chart
                HStack {
                    Text(columns.first?.label ?? "")
                    Spacer()
                    if columns.count > 1 { Text(columns.last?.label ?? "") }
                }
                .font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
            }
        }
        .padding(16)
        .background(palette.isDark ? palette.panel : palette.raised, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(palette.edge, lineWidth: 1)
        }
        .shadow(color: .black.opacity(palette.isDark ? 0.24 : 0.05), radius: 6, y: 2)
    }

    private var chart: some View {
        plot
        .chartXScale(domain: columns.map(\.id), range: .plotDimension(padding: 0))
        .chartXAxis(.hidden)
        .chartYAxis {
            AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { value in
                AxisGridLine().foregroundStyle(palette.edge)
                AxisValueLabel {
                    if let amount = value.as(Double.self) {
                        Text(metric.formatted(amount, compact: true))
                            .font(.geist(size: 10)).foregroundStyle(palette.fgSubtle)
                    }
                }
            }
        }
        .frame(height: 166)
        .chartOverlay { proxy in selectionLayer(proxy) }
        .accessibilityAdjustableAction { direction in
            let step = direction == .increment ? 1 : -1
            selected = min(columns.count - 1, max(0, (selected ?? (step > 0 ? -1 : columns.count)) + step))
        }
        .accessibilityValue(point.map { "\($0.label), \(metric.formatted($0.value))" } ?? caption)
    }

    private var plot: some View {
        Chart {
            ForEach(Array(columns.enumerated()), id: \.element.id) { index, column in
                bars(column, at: index)
            }
            if let point {
                RuleMark(x: .value("Selection", point.id))
                    .foregroundStyle(palette.fg.opacity(0.65))
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
            }
        }
    }

    @ChartContentBuilder private func bars(_ column: UsageColumn, at index: Int) -> some ChartContent {
        let bars = column.slices.isEmpty
            ? [UsageSlice(id: metric.rawValue, value: column.value ?? 0, color: palette.accent)]
            : column.slices
        ForEach(bars) { bar in
            BarMark(x: .value("Period", column.id), y: .value(metric.rawValue, bar.value),
                    width: .ratio(columns.count > 40 ? 0.86 : 0.7))
                .foregroundStyle(bar.color)
                .opacity(selected == nil || selected == index ? 1 : 0.3)
                .accessibilityLabel("\(column.label), \(bar.id)")
                .accessibilityValue(metric.formatted(column.value == nil ? nil : bar.value))
        }
    }

    private func selectionLayer(_ proxy: ChartProxy) -> some View {
        GeometryReader { geo in
            if let frame = proxy.plotFrame {
                let plot = geo[frame]
                Color.clear.contentShape(Rectangle())
                    .onTapGesture { location in
                        select(location.x - plot.minX, width: plot.width, tap: true)
                    }
                    .simultaneousGesture(
                        DragGesture(minimumDistance: 6)
                            .updating($scrubbing) { _, active, _ in active = true }
                            .onChanged { scrub($0, in: plot) }
                            .onEnded { scrub($0, in: plot) }
                    )
            }
        }
    }

    private func scrub(_ drag: DragGesture.Value, in plot: CGRect) {
        guard abs(drag.translation.width) > abs(drag.translation.height) else { return }
        select(drag.location.x - plot.minX, width: plot.width, tap: false)
    }

    private func select(_ x: CGFloat, width: CGFloat, tap: Bool) {
        let index = UsagePlot.index(x: x, width: width, count: columns.count, scrubbing: !tap)
        if !tap && index == nil { return }
        let next = tap && selected == index ? nil : index
        guard selected != next else { return }
        selected = next
        Haptics.selection(enabled: haptics)
    }
}

struct TokenSplit: View {
    let parts: [UsageSlice]
    @State private var selection: String?
    @Environment(\.palette) private var palette

    var body: some View {
        let total = parts.reduce(0) { $0 + $1.value }
        if total > 0 {
            VStack(spacing: 8) {
                GeometryReader { geo in
                    HStack(spacing: 0) {
                        ForEach(parts) { part in
                            Button { toggle(part.id) } label: {
                                Rectangle().fill(part.color)
                                    .opacity(selection == nil || selection == part.id ? 1 : 0.38)
                                    .frame(width: geo.size.width * part.value / total, height: 9)
                                    .frame(height: 28).contentShape(Rectangle())
                            }
                            .buttonStyle(PressableStyle()).accessibilityHidden(true)
                        }
                    }
                }
                .frame(height: 28)
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 22), GridItem(.flexible())], spacing: 4) {
                    ForEach(parts) { part in
                        Button { toggle(part.id) } label: {
                            HStack(spacing: 6) {
                                Circle().fill(part.color).frame(width: 7, height: 7)
                                Text(part.id).foregroundStyle(palette.fgMuted)
                                Spacer(minLength: 0)
                                Text(selection == part.id ? (part.value / total).formatted(.percent.precision(.fractionLength(1)))
                                     : formatCompactTokens(part.value))
                                    .monospacedDigit()
                            }
                            .font(.geist(.footnote)).frame(minHeight: 34).contentShape(Rectangle())
                        }
                        .buttonStyle(PressableStyle(pressedScale: 0.97))
                    }
                }
            }
        }
    }

    private func toggle(_ id: String) {
        selection = selection == id ? nil : id
    }
}

extension ScuttlePalette {
    func tokenSlices(input: Double, output: Double, read: Double, write: Double) -> [UsageSlice] {
        [
            UsageSlice(id: "Input", value: input, color: tokenInputColor),
            UsageSlice(id: "Output", value: output, color: tokenOutputColor),
            UsageSlice(id: "Cache read", value: read, color: tokenCacheReadColor),
            UsageSlice(id: "Cache write", value: write, color: tokenCacheWriteColor),
        ]
    }
}

func formatCompactTokens(_ count: Double) -> String {
    if count >= 1_000_000 { return String(format: "%.1fM", count / 1_000_000) }
    if count >= 1_000 { return String(format: "%.1fK", count / 1_000) }
    return "\(Int(count))"
}
