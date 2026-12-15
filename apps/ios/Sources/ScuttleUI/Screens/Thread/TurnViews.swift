import ScuttleCore
import SwiftUI

struct TurnView: View, Equatable {
    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.turn == rhs.turn && lhs.bot == rhs.bot && lhs.workerTitle == rhs.workerTitle
            && lhs.streaming == rhs.streaming && lhs.latestReply == rhs.latestReply
    }

    let turn: ThreadTurn
    let bot: AgentItem?
    let workerTitle: String?
    let streaming: StreamingState?
    let latestReply: Bool
    let onRespond: (PendingApproval, String) -> Void
    let retry: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: isBotThread ? 6 : 16) {
            if let workerTitle, turn.userMessage.hasPrefix("You are a delegated worker ") {
                DisclosureGroup {
                    Text(turn.userMessage)
                        .font(.geist(size: 15))
                        .foregroundStyle(palette.fgMuted)
                        .lineSpacing(3)
                        .textSelection(.enabled)
                } label: {
                    Text(workerTitle)
                        .font(.geist(size: 17, weight: .semibold))
                        .foregroundStyle(palette.fg)
                        .frame(minHeight: 44)
                }
                .tint(palette.fgSubtle)
                .accessibilityHint("Shows the full worker instructions")
            } else if !isInternal && !turn.userMessage.isEmpty {
                UserBubble(text: turn.userMessage, primary: isBotThread)
            }

            let thinking = (streaming?.thinkingText.isEmpty == false ? streaming?.thinkingText : nil) ?? turn.thinkingText
            WorkProgressView(
                turn: turn, thinkingText: thinking, running: isRunning,
                bot: isBotThread, replied: !assistantText.isEmpty)
                .padding(.leading, isBotThread ? 44 : 0)

            if turn.origin != "bounce" {
                DeliveredReply(input: replyInput, bot: bot, latest: latestReply)
            }

            ForEach(turn.approvals.filter(\.isPending)) { approval in
                ApprovalBanner(approval: approval) { onRespond(approval, $0) }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }

            if turn.error != nil || turn.status == "failed" {
                HStack(spacing: 10) {
                    Label(turn.error ?? "Turn failed", icon: .dangerCircle).foregroundStyle(palette.danger)
                    Spacer()
                    if !isInternal {
                        Button(action: retry) {
                            Text("Retry")
                                .font(.geist(size: 14, weight: .semibold))
                                .foregroundStyle(palette.fg)
                                .padding(.horizontal, 14)
                                .frame(height: 32)
                                .background(palette.chipFill, in: Capsule())
                                .contentShape(Capsule())
                        }
                        .buttonStyle(PressableStyle(pressedScale: 0.95))
                    }
                }
                .font(.geist(size: 15)).frame(minHeight: 36).accessibilityHint(turn.error ?? "")
            }
        }
        .animation(Motion.gentle, value: turn.approvals)
    }

    private var replyInput: ReplyInput {
        let activity = turn.activities.last { $0.kind != "thinking" }
        let approval = turn.approvals.first(where: \.isPending)
        let pause = approval?.id ?? (activity?.status == "running" ? activity?.id : nil)
        let duplicateError = turn.status == "failed" && assistantText == turn.error
        return ReplyInput(
            text: duplicateError ? "" : assistantText,
            status: isRunning ? "running" : turn.status,
            pause: isRunning ? pause : nil)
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
    @ScaledMetric(relativeTo: .body) private var size = 17.0

    var body: some View {
        Text(verbatim: text)
            .font(.geist(size: size))
            .foregroundStyle(primary ? palette.onPrimary : palette.fg)
            .lineSpacing(4)
            .padding(.horizontal, primary ? 12 : 14)
            .padding(.vertical, primary ? 6 : 8)
            .background(
                primary ? palette.primaryFill : palette.bubble,
                in: RoundedRectangle(cornerRadius: primary ? 9 : 14, style: .continuous)
            )
            .fixedSize(horizontal: false, vertical: true)
            .messageMenu(text)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.leading, 56)
    }
}

struct StreamingTurnView: View {
    let streaming: StreamingState
    let bot: AgentItem?

    var body: some View {
        StartingWorkLine()
        DeliveredReply(input: ReplyInput(text: streaming.assistantText, status: "running"), bot: bot, latest: true)
    }
}
