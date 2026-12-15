import ScuttleCore
import SwiftUI

struct TurnView: View, Equatable {
    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.turn == rhs.turn && lhs.isBotThread == rhs.isBotThread && lhs.workerTitle == rhs.workerTitle
            && lhs.streaming == rhs.streaming
    }

    let turn: ThreadTurn
    let isBotThread: Bool
    let workerTitle: String?
    let streaming: StreamingState?
    let onRespond: (PendingApproval, String) -> Void
    let retry: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: isBotThread ? 12 : 16) {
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

            VStack(alignment: .leading, spacing: isBotThread ? 0 : 16) {
                WorkProgressView(
                    turn: turn, thinkingText: thinkingText, running: isRunning,
                    bot: isBotThread, replied: !assistantText.isEmpty)

                if turn.origin != "bounce" {
                    DeliveredReply(input: replyInput, bubbles: isBotThread)
                }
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
        let boundary: ReplyBoundary?
        if let approval = turn.approvals.first(where: \.isPending) {
            boundary = .approval(approval.id)
        } else if let activity = turn.activities.last(where: { $0.kind != "thinking" }), activity.status == "running" {
            boundary = .tool(activity.id)
        } else {
            boundary = nil
        }

        let duplicateError = turn.status == "failed" && assistantText == turn.error
        return ReplyInput(
            text: duplicateError ? "" : assistantText,
            status: isRunning ? "running" : turn.status,
            boundary: isRunning ? boundary : nil)
    }

    private var thinkingText: String {
        guard let streaming, !streaming.thinkingText.isEmpty else { return turn.thinkingText }
        return streaming.thinkingText
    }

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
                in: RoundedRectangle(cornerRadius: primary ? 16 : 14, style: .continuous)
            )
            .fixedSize(horizontal: false, vertical: true)
            .messageMenu(text)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.leading, 56)
    }
}

struct StreamingTurnView: View {
    let streaming: StreamingState
    let isBotThread: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: isBotThread ? 0 : 16) {
            StartingWorkLine(bot: isBotThread)
            DeliveredReply(input: ReplyInput(text: streaming.assistantText, status: "running"), bubbles: isBotThread)
        }
    }
}
