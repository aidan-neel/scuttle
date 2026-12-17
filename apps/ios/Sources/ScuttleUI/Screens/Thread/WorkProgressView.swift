import ScuttleCore
import SwiftUI

struct WorkProgressView: View {
    let turn: ThreadTurn
    let thinkingText: String
    let running: Bool
    let bot: Bool
    let replied: Bool
    var localSend = false
    var history = false
    var hasPendingApproval: Bool? = nil
    var now: () -> Date = { .now }

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var isExpanded = false
    @State private var due = false
    @State private var revealed = false

    private var steps: [ActivityItem] {
        turn.activities.filter { $0.kind != "thinking" }
    }

    private var failedCount: Int {
        steps.count { $0.status == "failed" || $0.kind == "error" }
    }

    private var hasTrace: Bool {
        !steps.isEmpty || !thinkingText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var age: TimeInterval {
        guard let start = Formatting.parseISO8601(turn.startedAt) else { return 1 }
        return max(0, now().timeIntervalSince(start))
    }

    private var canReveal: Bool {
        running && due && (!replied || steps.contains { $0.status == "running" })
    }

    private var waiting: Bool {
        running && (hasPendingApproval ?? turn.approvals.contains(where: \.isPending))
    }

    private var visible: Bool {
        if history { return true }
        if running { return snapshot || revealed || waiting }
        return revealed || hasTrace || (turn.durationMs ?? 0) > 0 || turn.completedAt != nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if visible || (localSend && running) {
                content
                    .workRowSpacing(bot: bot)
                    .opacity(visible ? 1 : 0)
                    .accessibilityHidden(!visible)
                    .allowsHitTesting(visible)
                    .transition(.opacity.combined(with: .offset(y: -3)))
            }
        }
        .animation(reduced ? nil : .smooth(duration: 0.27), value: visible)
        .task(id: running) {
            guard running, !snapshot, !revealed else { return }
            let delay = 0.5 - age
            guard delay > 0 else {
                revealed = true
                return
            }
            try? await Task.sleep(for: .seconds(delay))
            if !Task.isCancelled { due = true }
        }
        .onChange(of: running) { isExpanded = false }
        .onChange(of: waiting, initial: true) {
            if waiting { revealed = true }
        }
        .onDisappear { isExpanded = false }
        .onChange(of: canReveal) {
            if canReveal { revealed = true }
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                guard hasTrace else { return }
                withAnimation(reduced ? nil : .smooth(duration: 0.32)) {
                    isExpanded.toggle()
                }
            } label: {
                HStack(spacing: 4) {
                    statusClock
                        .animation(reduced ? nil : .easeInOut(duration: 0.24), value: running)
                    if hasTrace {
                        ScuttleIcon(.chevronRight, size: 12)
                            .foregroundStyle(toneColor)
                            .rotationEffect(.degrees(isExpanded ? 90 : 0))
                            .animation(.easeOut(duration: 0.16), value: isExpanded)
                    }
                }
                .frame(minHeight: 24)
                .contentShape(Rectangle().inset(by: -6))
            }
            .buttonStyle(PressableStyle(pressedScale: 0.96))
            .disabled(!hasTrace)
            .accessibilityValue(isExpanded ? "Expanded" : "Collapsed")

            if isExpanded && hasTrace {
                traceContent
                    .transition(.opacity)
            }
        }
    }

    private var toneColor: Color {
        if turn.status == "failed" { return palette.danger.opacity(0.85) }
        return running ? palette.fgMuted : palette.fgFaint
    }

    private var leadWord: String {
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
        if waiting {
            Text("Waiting for an answer")
                .font(.geist(size: 14, weight: .regular))
                .foregroundStyle(toneColor)
        } else if running {
            WorkingClock(start: Formatting.parseISO8601(turn.startedAt) ?? .now)
                .transition(.opacity)
        } else {
            let ms = settledMs
            Text("\(leadWord) \(Self.formatElapsed(ms))\(failedSuffix)")
                .font(.geist(size: 14, weight: .regular).monospacedDigit())
                .foregroundStyle(toneColor)
                .transition(.opacity)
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

    @ViewBuilder private var traceContent: some View {
        let trimmedThinking = thinkingText.trimmingCharacters(in: .whitespacesAndNewlines)
        let visibleSteps = running ? Array(steps.suffix(6)) : steps
        let earlier = steps.count - visibleSteps.count

        VStack(alignment: .leading, spacing: 6) {
            if !trimmedThinking.isEmpty && !running {
                Text(trimmedThinking)
                    .font(.geist(size: 14))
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
                    .font(.geist(size: 13).monospacedDigit())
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

    nonisolated static func formatElapsed(_ ms: Double) -> String {
        let total = max(0, Int((ms / 1000).rounded(.down)))
        if total < 60 { return "\(total)s" }
        let mins = total / 60
        if mins < 60 { return String(format: "%dm %02ds", mins, total % 60) }
        return String(format: "%dh %02dm", mins / 60, mins % 60)
    }
}

private extension View {
    func workRowSpacing(bot: Bool) -> some View {
        padding(.leading, bot ? MarkdownBubbleView.textInset : 0)
            .padding(.bottom, 4)
    }
}

struct StartingWorkLine: View {
    var bot = false

    @State private var start = Date()
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var shown = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if shown || snapshot {
                WorkingClock(start: start)
                    .frame(minHeight: 24)
                    .workRowSpacing(bot: bot)
                    .transition(.opacity)
            }
        }
        .task {
            guard !shown, !snapshot else { return }
            try? await Task.sleep(for: .milliseconds(500))
            guard !Task.isCancelled else { return }
            withAnimation(reduced ? nil : .easeOut(duration: 0.2)) { shown = true }
        }
    }
}

private struct WorkingClock: View {
    let start: Date

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        Group {
            if snapshot {
                Text("Working for 1s").foregroundStyle(palette.fgMuted)
            } else {
                TimelineView(.periodic(from: start, by: 1)) { context in
                    let ms = max(1000, context.date.timeIntervalSince(start) * 1000)
                    ShimmerText(text: "Working for \(WorkProgressView.formatElapsed(ms))")
                }
            }
        }
        .font(.geist(size: 14).monospacedDigit())
    }
}

private struct ShimmerText: View {
    let text: String

    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if !reduceMotion {
            Text(text)
                .foregroundStyle(palette.fg)
                .contentTransition(.numericText())
                .animation(.timingCurve(0.23, 1, 0.32, 1, duration: 0.22), value: text)
                .mask {
                    GeometryReader { geometry in
                        let width = geometry.size.width
                        LinearGradient(
                            stops: [
                                .init(color: .black.opacity(0.69), location: 0.4),
                                .init(color: .black, location: 0.5),
                                .init(color: .black.opacity(0.69), location: 0.6),
                            ],
                            startPoint: .leading, endPoint: .trailing)
                            .frame(width: width * 3)
                            .keyframeAnimator(initialValue: -2.0, repeating: true) { view, x in
                                view.offset(x: width * x)
                            } keyframes: { _ in
                                LinearKeyframe(0, duration: 1.56, timingCurve: .bezier(
                                    startControlPoint: .init(x: 0.4, y: 0), endControlPoint: .init(x: 0.2, y: 1)))
                                LinearKeyframe(0, duration: 0.84)
                            }
                    }
                }
        } else {
            Text(text).foregroundStyle(palette.fgMuted)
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

    private var iconName: MynaIcon {
        switch step.kind {
        case "command": return .terminal
        case "file", "read", "edit": return .file
        case "search": return .search
        case "error": return .dangerCircle
        case "compaction", "thinking": return .sparkles
        default: return .cog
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
                            ScuttleIcon(iconName, size: 15)
                                .foregroundStyle(failed ? palette.danger.opacity(0.85) : palette.fgFaint)
                        }
                    }
                    .frame(width: 14, height: 14)

                    Text(live && !step.activeLabel.isEmpty ? step.activeLabel : step.label)
                        .font(.geist(size: 14))
                        .foregroundStyle(live ? palette.fgMuted : (failed ? palette.danger.opacity(0.9) : palette.fgSubtle))
                        .lineLimit(1)
                        .truncationMode(.middle)

                    if let ms = step.durationMs, !live, ms >= 1000 {
                        Text(WorkProgressView.formatElapsed(ms))
                            .font(.geist(size: 13).monospacedDigit())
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
                    .font(.geist(size: 13, mono: true))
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
