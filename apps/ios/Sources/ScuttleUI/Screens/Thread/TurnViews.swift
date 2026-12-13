import ScuttleCore
import SwiftUI

/// One exchange in the transcript, laid out like the desktop thread: the user's bubble, a
/// collapsible "Worked for" line, the bot's prose, live status, its workers, and approvals.
struct TurnView: View {
    let turn: ThreadTurn
    let avatar: BotAvatar
    let livePhrase: String?
    let streaming: StreamingState?
    let onRespond: (PendingApproval, String) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            UserBubble(text: turn.userMessage)
            WorkedLine(turn: turn, thinkingText: streaming?.thinkingText ?? turn.thinkingText)

            if !assistantText.isEmpty {
                HStack(alignment: .top, spacing: 10) {
                    BotIdenticonView(avatar: avatar, size: 18, mood: isRunning ? .working : .idle)
                        .padding(.top, 2)
                    MarkdownView(text: assistantText)
                }
            }

            if let livePhrase {
                LivePhraseLine(phrase: livePhrase)
                    .padding(.leading, 28)
            }

            if !turn.activities.isEmpty {
                WorkerList(activities: turn.activities)
                    .padding(.leading, 28)
            }

            ForEach(turn.approvals) { approval in
                ApprovalCard(approval: approval) { optionId in
                    onRespond(approval, optionId)
                }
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

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)

        HStack {
            Spacer(minLength: 56)
            Text(text)
                .font(.system(size: 15))
                .foregroundStyle(palette.fg)
                .lineSpacing(2.5)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(palette.bubble, in: shape)
                .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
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

struct StreamingTurnView: View {
    let streaming: StreamingState
    let avatar: BotAvatar

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            BotIdenticonView(avatar: avatar, size: 18, mood: streaming.assistantText.isEmpty ? .thinking : .working)
                .padding(.top, 2)
            if streaming.assistantText.isEmpty {
                LivePhraseLine(phrase: "Thinking")
            } else {
                MarkdownView(text: streaming.assistantText)
            }
        }
    }
}
