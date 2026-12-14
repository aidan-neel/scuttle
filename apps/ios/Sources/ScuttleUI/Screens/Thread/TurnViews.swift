import ScuttleCore
import SwiftUI

struct TurnView: View, Equatable {
    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.turn == rhs.turn && lhs.bot == rhs.bot && lhs.workerTitle == rhs.workerTitle
            && lhs.streaming == rhs.streaming
    }

    let turn: ThreadTurn
    let bot: AgentItem?
    let workerTitle: String?
    let streaming: StreamingState?
    let onRespond: (PendingApproval, String) -> Void
    let retry: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let workerTitle, turn.userMessage.hasPrefix("You are a delegated worker ") {
                DisclosureGroup {
                    Text(turn.userMessage)
                        .font(.subheadline)
                        .foregroundStyle(palette.fgMuted)
                        .textSelection(.enabled)
                } label: {
                    Text(workerTitle)
                        .font(.headline)
                        .frame(minHeight: 44)
                }
                .accessibilityHint("Shows the full worker instructions")
            } else if !isInternal && !turn.userMessage.isEmpty {
                UserBubble(text: turn.userMessage, primary: isBotThread)
            }

            let thinking = (streaming?.thinkingText.isEmpty == false ? streaming?.thinkingText : nil) ?? turn.thinkingText
            let showWork = isRunning || !turn.activities.isEmpty || !thinking.isEmpty
            if showWork {
                WorkProgressView(
                    turn: turn,
                    thinkingText: thinking,
                    running: isRunning
                )
            }

            if turn.origin != "bounce" && !assistantText.isEmpty {
                MarkdownView(text: assistantText, bubbles: isBotThread)
            }

            ForEach(turn.approvals.filter(\.isPending)) { approval in
                ApprovalBanner(approval: approval) { onRespond(approval, $0) }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }

            if turn.error != nil || turn.status == "failed" {
                HStack {
                    Label("Turn failed", systemImage: "xmark.circle").foregroundStyle(palette.danger)
                    Spacer()
                    if !isInternal {
                        Button("Retry", action: retry).foregroundStyle(palette.accentText).buttonStyle(PressableStyle())
                    }
                }
                .font(.subheadline).frame(minHeight: 30).accessibilityHint(turn.error ?? "")
            }
        }
        .animation(Motion.gentle, value: turn.approvals)
    }

    private var isBotThread: Bool { bot != nil }

    private var isInternal: Bool { turn.origin == "system" || turn.origin == "bounce" }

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

struct StreamingTurnView: View {
    let streaming: StreamingState
    let bot: AgentItem?

    var body: some View {
        if streaming.assistantText.isEmpty {
            StartingWorkLine()
        } else {
            MarkdownView(text: streaming.assistantText, bubbles: bot != nil)
        }
    }
}
