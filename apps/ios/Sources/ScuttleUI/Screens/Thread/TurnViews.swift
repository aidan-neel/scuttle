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
        VStack(alignment: .leading, spacing: 14) {
            if !turn.userMessage.isEmpty { UserBubble(text: turn.userMessage, primary: isBotThread) }

            let thinking = (streaming?.thinkingText.isEmpty == false ? streaming?.thinkingText : nil) ?? turn.thinkingText
            let showWork = isRunning || !turn.activities.isEmpty || !thinking.isEmpty
            if showWork {
                WorkProgressView(
                    turn: turn,
                    thinkingText: thinking,
                    livePhrase: livePhrase,
                    running: isRunning
                )
            }

            if !assistantText.isEmpty || (isBotThread && isRunning) {
                AssistantMessage(text: assistantText, bot: bot, running: isRunning)
            }

            ForEach(turn.approvals.filter(\.isPending)) { approval in
                ApprovalBanner(approval: approval) { onRespond(approval, $0) }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }

            if turn.error != nil || turn.status == "failed" {
                HStack {
                    Label("Turn failed", systemImage: "xmark.circle").foregroundStyle(palette.danger)
                    Spacer()
                    Button("Retry", action: retry).foregroundStyle(palette.accentText).buttonStyle(PressableStyle())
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
    var primary: Bool = false

    @Environment(\.palette) private var palette
    @ScaledMetric(relativeTo: .body) private var size = 16.0

    var body: some View {
        Text(text)
            .font(.system(size: size))
            .foregroundStyle(primary ? palette.onPrimary : palette.fg)
            .lineSpacing(3)
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(
                primary ? palette.primaryFill : palette.bubble,
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.leading, 48)
    }
}

struct BotTypingBubble: View {
    var following: Bool = false

    @Environment(\.palette) private var palette
    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<3, id: \.self) { _ in Circle().fill(palette.fgMuted).frame(width: 5.5, height: 5.5) }
        }
        .padding(.horizontal, 12).frame(height: 32)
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
            StartingWorkLine()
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
        VStack(alignment: .leading, spacing: 4) {
            if !text.isEmpty {
                MarkdownView(text: text, bubbles: bot != nil, followedByTyping: bot != nil && running)
            }
            if bot != nil && running { BotTypingBubble(following: !text.isEmpty) }
        }
    }
}
