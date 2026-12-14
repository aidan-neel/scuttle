import ScuttleCore
import SwiftUI

struct WorkProgressView: View {
    let turn: ThreadTurn
    let thinkingText: String
    let livePhrase: String?
    let running: Bool

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var isExpanded = false

    private var steps: [ActivityItem] {
        turn.activities.filter { $0.kind != "thinking" }
    }

    private var failedCount: Int {
        steps.count { $0.status == "failed" || $0.kind == "error" }
    }

    private var hasTrace: Bool {
        !steps.isEmpty || !thinkingText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var activeSubtitle: String? {
        guard running, !isExpanded else { return nil }
        if let pending = turn.approvals.first(where: \.isPending) {
            let title = pending.title.trimmingCharacters(in: .whitespacesAndNewlines)
            return title.isEmpty ? "Waiting on your input" : "Waiting on you · \(title)"
        }
        if let livePhrase {
            let trimmed = livePhrase.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty, trimmed.lowercased() != "thinking" { return trimmed }
        }
        if let active = steps.last(where: { $0.status == "running" }) {
            let text = active.activeLabel.trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? active.label : text
        }
        if let last = steps.last {
            let text = last.label.trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? nil : text
        }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                guard hasTrace else { return }
                withAnimation(.spring(response: 0.26, dampingFraction: 0.88)) {
                    isExpanded.toggle()
                }
            } label: {
                HStack(spacing: 4) {
                    statusClock
                    if hasTrace {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(toneColor)
                            .rotationEffect(.degrees(isExpanded ? 90 : 0))
                            .animation(.easeOut(duration: 0.16), value: isExpanded)
                    }
                }
                .padding(.vertical, 3)
                .contentShape(Rectangle().inset(by: -6))
            }
            .buttonStyle(PressableStyle(pressedScale: 0.96))
            .disabled(!hasTrace)
            .accessibilityValue(isExpanded ? "Expanded" : "Collapsed")

            if let activeSubtitle {
                ShimmerText(
                    text: activeSubtitle,
                    active: !snapshot,
                    baseColor: palette.fgSubtle,
                    highlightColor: palette.fg
                )
                .font(.system(size: 13))
                .lineLimit(1)
                .truncationMode(.tail)
                .transition(.opacity)
            }

            if isExpanded && hasTrace {
                traceContent
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    private var toneColor: Color {
        if turn.status == "failed" { return palette.danger.opacity(0.85) }
        return running ? palette.fgMuted : palette.fgSubtle
    }

    private var leadWord: String {
        if running { return "Working for" }
        switch turn.status {
        case "interrupted": return "Stopped after"
        case "failed": return "Failed after"
        default: return "Worked for"
        }
    }

    private var failedSuffix: String {
        guard !running, turn.status == "completed", failedCount > 0 else { return "" }
        return ", \(failedCount) failed"
    }

    @ViewBuilder private var statusClock: some View {
        if running && !snapshot {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                let ms = elapsedMs(at: context.date)
                ShimmerText(
                    text: "\(leadWord) \(Self.formatElapsed(ms))",
                    active: true,
                    baseColor: palette.fgMuted,
                    highlightColor: palette.fg
                )
                .font(.system(size: 13.5, weight: .regular).monospacedDigit())
                .contentTransition(.numericText())
            }
        } else {
            let ms = settledMs
            Text("\(leadWord) \(Self.formatElapsed(ms))\(failedSuffix)")
                .font(.system(size: 13.5, weight: .regular).monospacedDigit())
                .foregroundStyle(toneColor)
        }
    }

    private var settledMs: Double {
        if let durationMs = turn.durationMs, durationMs > 0 { return max(1000, durationMs) }
        if let start = Formatting.parseISO8601(turn.startedAt),
           let endStr = turn.completedAt,
           let end = Formatting.parseISO8601(endStr) {
            return max(1000, end.timeIntervalSince(start) * 1000)
        }
        let summed = steps.compactMap(\.durationMs).reduce(0, +)
        return max(1000, summed)
    }

    private func elapsedMs(at now: Date) -> Double {
        guard let start = Formatting.parseISO8601(turn.startedAt) else { return 1000 }
        return max(1000, now.timeIntervalSince(start) * 1000)
    }

    @ViewBuilder private var traceContent: some View {
        let trimmedThinking = thinkingText.trimmingCharacters(in: .whitespacesAndNewlines)
        let visibleSteps = running ? Array(steps.suffix(6)) : steps
        let earlier = steps.count - visibleSteps.count

        VStack(alignment: .leading, spacing: 6) {
            if !trimmedThinking.isEmpty && !running {
                Text(trimmedThinking)
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.fgMuted)
                    .lineSpacing(2.5)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.leading, 10)
                    .overlay(alignment: .leading) {
                        Rectangle().fill(palette.edgeStrong).frame(width: 1.5)
                    }
            }
            if earlier > 0 {
                Text(earlier == 1 ? "1 earlier step" : "\(earlier) earlier steps")
                    .font(.system(size: 11.5).monospacedDigit())
                    .foregroundStyle(palette.fgFaint)
                    .padding(.leading, 20)
            }
            if !visibleSteps.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(visibleSteps) { step in
                        TraceStepRow(step: step, live: running && step.status == "running")
                    }
                }
            }
        }
        .padding(.top, 2)
    }

    static func formatElapsed(_ ms: Double) -> String {
        let total = max(1, Int((ms / 1000).rounded(.down)))
        if total < 60 { return "\(total)s" }
        let mins = total / 60
        let secs = total % 60
        if mins < 60 {
            return secs == 0 ? "\(mins)m" : "\(mins)m \(secs)s"
        }
        let hours = mins / 60
        let remMins = mins % 60
        return remMins == 0 ? "\(hours)h" : "\(hours)h \(remMins)m"
    }
}

struct StartingWorkLine: View {
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var startedAt = Date()

    var body: some View {
        Group {
            if snapshot {
                Text("Working for 1s")
                    .font(.system(size: 13).monospacedDigit())
                    .foregroundStyle(palette.fgMuted)
            } else {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let ms = max(1000, context.date.timeIntervalSince(startedAt) * 1000)
                    ShimmerText(
                        text: "Working for \(WorkProgressView.formatElapsed(ms))",
                        active: true,
                        baseColor: palette.fgMuted,
                        highlightColor: palette.fg
                    )
                    .font(.system(size: 13).monospacedDigit())
                    .contentTransition(.numericText())
                }
            }
        }
        .padding(.vertical, 3)
    }
}

struct ShimmerText: View {
    let text: String
    let active: Bool
    let baseColor: Color
    let highlightColor: Color

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var phase: CGFloat = -0.6

    var body: some View {
        let animate = active && !reduceMotion
        Text(text)
            .foregroundStyle(baseColor)
            .overlay {
                if animate {
                    GeometryReader { geo in
                        let width = max(geo.size.width, 40)
                        LinearGradient(
                            colors: [.clear, highlightColor.opacity(0.9), .clear],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                        .frame(width: width * 0.55)
                        .offset(x: phase * width)
                    }
                    .mask(Text(text))
                    .allowsHitTesting(false)
                }
            }
            .onAppear {
                guard animate else { return }
                phase = -0.6
                withAnimation(.linear(duration: 1.5).repeatForever(autoreverses: false)) {
                    phase = 1.25
                }
            }
            .onChange(of: animate) { _, isOn in
                if isOn {
                    phase = -0.6
                    withAnimation(.linear(duration: 1.5).repeatForever(autoreverses: false)) {
                        phase = 1.25
                    }
                } else {
                    phase = -0.6
                }
            }
    }
}

private struct TraceStepRow: View {
    let step: ActivityItem
    let live: Bool

    @Environment(\.palette) private var palette
    @State private var open = false

    private var detail: String {
        step.detail?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    private var failed: Bool {
        step.status == "failed" || step.kind == "error"
    }

    private var iconName: String {
        switch step.kind {
        case "command": return "terminal"
        case "file", "read", "edit": return "doc"
        case "search": return "magnifyingglass"
        case "error": return "exclamationmark.circle"
        case "compaction", "thinking": return "sparkles"
        default: return "gearshape"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button {
                guard !detail.isEmpty else { return }
                withAnimation(.easeOut(duration: 0.16)) { open.toggle() }
            } label: {
                HStack(spacing: 7) {
                    Group {
                        if live {
                            ActivitySpinner(size: 10)
                        } else {
                            Image(systemName: iconName)
                                .font(.system(size: 11))
                                .foregroundStyle(failed ? palette.danger.opacity(0.85) : palette.fgFaint)
                        }
                    }
                    .frame(width: 14, height: 14)

                    Text(live && !step.activeLabel.isEmpty ? step.activeLabel : step.label)
                        .font(.system(size: 13))
                        .foregroundStyle(live ? palette.fgMuted : (failed ? palette.danger.opacity(0.9) : palette.fgSubtle))
                        .lineLimit(1)
                        .truncationMode(.middle)

                    if let ms = step.durationMs, !live, ms >= 1000 {
                        Text(WorkProgressView.formatElapsed(ms))
                            .font(.system(size: 11.5).monospacedDigit())
                            .foregroundStyle(palette.fgFaint)
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 22)
                .contentShape(Rectangle())
            }
            .buttonStyle(RowButtonStyle())
            .disabled(detail.isEmpty)

            if open && !detail.isEmpty {
                Text(detail)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(palette.fgMuted)
                    .lineLimit(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(palette.panel, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .padding(.leading, 20)
                    .textSelection(.enabled)
            }
        }
    }
}
