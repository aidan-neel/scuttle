import ScuttleCore
import SwiftUI

/// One exchange in the transcript: full-width layout without a left avatar gutter, using
/// Scuttle's primary user bubble + stacked bot message bubbles for bot conversations and
/// borderless prose for regular threads.
struct TurnView: View {
    let turn: ThreadTurn
    let isBotThread: Bool
    let livePhrase: String?
    let streaming: StreamingState?
    let onRespond: (PendingApproval, String) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: isBotThread ? 10 : 14) {
            UserBubble(text: turn.userMessage, isBotThread: isBotThread)
            WorkedLine(turn: turn, thinkingText: streaming?.thinkingText ?? turn.thinkingText)

            if !assistantText.isEmpty || (isBotThread && isRunning) {
                VStack(alignment: .leading, spacing: 4) {
                    if !assistantText.isEmpty {
                        MarkdownView(
                            text: assistantText,
                            bubbles: isBotThread,
                            followedByTyping: isBotThread && isRunning
                        )
                    }
                    if isBotThread && isRunning {
                        BotTypingBubble(following: !assistantText.isEmpty)
                    }
                }
            }

            if let livePhrase {
                LivePhraseLine(phrase: livePhrase)
                    .padding(.top, 2)
            }

            if !turn.activities.isEmpty {
                WorkerList(activities: turn.activities)
                    .padding(.top, 2)
            }

            ForEach(turn.approvals) { approval in
                ApprovalCard(approval: approval) { optionId in
                    onRespond(approval, optionId)
                }
                .padding(.top, 2)
            }

            if let error = turn.error {
                Label(error, systemImage: "exclamationmark.triangle")
                    .font(.system(size: 13))
                    .foregroundStyle(palette.warning)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var isRunning: Bool {
        turn.status == "running" || streaming != nil
    }

    private var assistantText: String {
        guard let streaming, streaming.turnId == turn.id, !streaming.assistantText.isEmpty else {
            return turn.assistantMessage
        }
        return streaming.assistantText
    }
}

struct UserBubble: View {
    let text: String
    var isBotThread: Bool = false

    @Environment(\.palette) private var palette

    var body: some View {
        let cornerRadius: CGFloat = isBotThread ? 12 : 14
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)

        HStack {
            Spacer(minLength: 48)
            Text(text)
                .font(.system(size: isBotThread ? 14.5 : 15))
                .foregroundStyle(isBotThread ? Color.white : palette.fg)
                .lineSpacing(2.5)
                .padding(.horizontal, isBotThread ? 12 : 14)
                .padding(.vertical, isBotThread ? 8 : 10)
                .background(isBotThread ? palette.accent : palette.bubble, in: shape)
                .overlay {
                    if !isBotThread {
                        shape.strokeBorder(palette.edge, lineWidth: 0.5)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
    }
}

private struct WorkedLine: View {
    let turn: ThreadTurn
    let thinkingText: String

    @Environment(\.palette) private var palette
    @State private var isExpanded = false

    var body: some View {
        VStack(spacing: 10) {
            Button {
                withAnimation(Motion.gentle) { isExpanded.toggle() }
            } label: {
                HStack(spacing: 4) {
                    Text(title)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 9, weight: .semibold))
                        .rotationEffect(.degrees(isExpanded ? 90 : 0))
                }
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(palette.fgFaint)
                .padding(.vertical, 4)
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle(pressedScale: 0.98))
            .disabled(thinkingText.isEmpty)

            if isExpanded {
                Text(thinkingText)
                    .font(.system(size: 13))
                    .italic()
                    .foregroundStyle(palette.fgMuted)
                    .lineSpacing(2.5)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.leading, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .overlay(alignment: .leading) {
                        Rectangle().fill(palette.edgeStrong).frame(width: 2)
                    }
                    .transition(.opacity)
            }
        }
    }

    private var title: String {
        guard let durationMs = turn.durationMs else {
            return turn.status == "running" ? "Working" : "Thought"
        }
        return "Worked for \(Self.durationText(durationMs))"
    }

    private static func durationText(_ ms: Double) -> String {
        let seconds = Int((ms / 1000).rounded())
        guard seconds >= 60 else { return "\(max(seconds, 1))s" }
        return "\(seconds / 60)m \(seconds % 60)s"
    }
}

struct LivePhraseLine: View {
    let phrase: String

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 7) {
            ActivitySpinner(size: 11, lineWidth: 1.5)
            Text(phrase)
                .font(.system(size: 13, weight: .medium).monospacedDigit())
                .foregroundStyle(palette.fgMuted)
        }
        .accessibilityElement(children: .combine)
    }
}

struct BotTypingBubble: View {
    var following: Bool = false

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @State private var pulse = false

    var body: some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: following ? 5 : 14,
            bottomLeadingRadius: 14,
            bottomTrailingRadius: 14,
            topTrailingRadius: 14,
            style: .continuous
        )

        HStack(spacing: 5) {
            ForEach(0..<3, id: \.self) { index in
                RoundedRectangle(cornerRadius: 2.2, style: .continuous)
                    .fill(palette.accent.opacity(0.62))
                    .overlay {
                        RoundedRectangle(cornerRadius: 2.2, style: .continuous)
                            .fill(palette.fg.opacity(0.35))
                    }
                    .frame(width: 7, height: 7)
                    .rotationEffect(.degrees(pulse && !isSnapshotRendering ? -10 : 14))
                    .offset(y: pulse && !isSnapshotRendering ? -2.5 : 0.5)
                    .opacity(pulse && !isSnapshotRendering ? 1 : 0.55)
                    .animation(
                        isSnapshotRendering
                            ? nil
                            : .easeInOut(duration: 0.55)
                                .repeatForever(autoreverses: true)
                                .delay(Double(index) * 0.14),
                        value: pulse
                    )
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 36)
        .background(palette.bubble, in: shape)
        .overlay { shape.strokeBorder(palette.hairline, lineWidth: 0.5) }
        .onAppear {
            if !isSnapshotRendering { pulse = true }
        }
        .accessibilityLabel("Typing")
    }
}

struct StreamingTurnView: View {
    let streaming: StreamingState
    let isBotThread: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if streaming.assistantText.isEmpty {
                if isBotThread {
                    BotTypingBubble(following: false)
                } else {
                    LivePhraseLine(phrase: "Thinking")
                }
            } else {
                MarkdownView(
                    text: streaming.assistantText,
                    bubbles: isBotThread,
                    followedByTyping: isBotThread
                )
                if isBotThread {
                    BotTypingBubble(following: true)
                }
            }
        }
    }
}
