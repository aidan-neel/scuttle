import ScuttleCore
import SwiftUI

struct TurnView: View, Equatable {
    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.turn == rhs.turn && lhs.bot == rhs.bot && lhs.livePhrase == rhs.livePhrase
            && lhs.streaming == rhs.streaming
    }

    let turn: ThreadTurn
    let bot: AgentItem?
    let livePhrase: String?
    let streaming: StreamingState?
    let onRespond: (PendingApproval, String) -> Void
    let retry: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if !turn.userMessage.isEmpty { UserBubble(text: turn.userMessage) }
            let thinking = (streaming?.thinkingText.isEmpty == false ? streaming?.thinkingText : nil) ?? turn.thinkingText
            if !thinking.isEmpty { WorkedLine(turn: turn, thinkingText: thinking) }

            if !assistantText.isEmpty || (isBotThread && isRunning) {
                AssistantMessage(text: assistantText, bot: bot, running: isRunning)
            }

            if let livePhrase {
                LivePhraseLine(phrase: livePhrase)
                    .padding(.top, 2)
            }

            if !turn.activities.isEmpty { ToolRows(activities: turn.activities) }

            ForEach(turn.approvals.filter(\.isPending)) { approval in
                ApprovalBanner(approval: approval) { onRespond(approval, $0) }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }

            if turn.error != nil || turn.status == "failed" {
                HStack {
                    Label("Turn failed", systemImage: "xmark.circle").foregroundStyle(palette.danger)
                    Spacer()
                    Button("Retry", action: retry).foregroundStyle(palette.accentText).buttonStyle(.plain)
                }
                .font(.subheadline).frame(minHeight: 30).accessibilityHint(turn.error ?? "")
            }
        }
        .animation(Motion.gentle, value: turn.approvals)
    }

    private var isBotThread: Bool { bot != nil }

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
    @ScaledMetric(relativeTo: .body) private var size = 16.0

    var body: some View {
        Text(text)
            .font(.system(size: size)).foregroundStyle(palette.fg).lineSpacing(3)
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(palette.bubble, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 48)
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
                .foregroundStyle(palette.fgSubtle)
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
            WorkingDot()
            Text(phrase)
                .font(.system(size: 13, weight: .medium).monospacedDigit())
                .foregroundStyle(palette.fgMuted)
        }
        .frame(minHeight: 30)
        .accessibilityElement(children: .combine)
    }
}

struct BotTypingBubble: View {
    var following: Bool = false

    @Environment(\.palette) private var palette
    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<3, id: \.self) { _ in Circle().fill(palette.fgMuted).frame(width: 6, height: 6) }
        }
        .padding(.horizontal, 14).frame(height: 36)
        .background(
            palette.bubble,
            in: UnevenRoundedRectangle(
                topLeadingRadius: following ? 5 : 14,
                bottomLeadingRadius: 14, bottomTrailingRadius: 14, topTrailingRadius: 14, style: .continuous)
        )
        .accessibilityLabel("Typing")
    }
}

struct StreamingTurnView: View {
    let streaming: StreamingState
    let bot: AgentItem?

    var body: some View {
        if bot == nil && streaming.assistantText.isEmpty {
            LivePhraseLine(phrase: "Thinking")
        } else {
            AssistantMessage(text: streaming.assistantText, bot: bot, running: true)
        }
    }
}

private struct AssistantMessage: View {
    let text: String
    let bot: AgentItem?
    let running: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            if let bot {
                BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 24, mood: running ? .working : .idle)
            }
            VStack(alignment: .leading, spacing: 4) {
                if !text.isEmpty {
                    MarkdownView(text: text, bubbles: bot != nil, followedByTyping: bot != nil && running)
                }
                if bot != nil && running { BotTypingBubble(following: !text.isEmpty) }
            }
        }
    }
}
