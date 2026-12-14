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
        VStack(alignment: .leading, spacing: 16) {
            if let workerTitle, turn.userMessage.hasPrefix("You are a delegated worker ") {
                DisclosureGroup {
                    Text(turn.userMessage)
                        .font(.system(size: 15))
                        .foregroundStyle(palette.fgMuted)
                        .lineSpacing(3)
                        .textSelection(.enabled)
                } label: {
                    Text(workerTitle)
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(palette.fg)
                        .frame(minHeight: 44)
                }
                .tint(palette.fgSubtle)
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
                VStack(alignment: .leading, spacing: 6) {
                    MarkdownView(text: assistantText, bubbles: isBotThread)
                    if !isRunning {
                        CopyMessageButton(text: assistantText)
                    }
                }
            }

            ForEach(turn.approvals.filter(\.isPending)) { approval in
                ApprovalBanner(approval: approval) { onRespond(approval, $0) }
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }

            if turn.error != nil || turn.status == "failed" {
                HStack(spacing: 10) {
                    Label("Turn failed", systemImage: "exclamationmark.circle").foregroundStyle(palette.danger)
                    Spacer()
                    if !isInternal {
                        Button(action: retry) {
                            Text("Retry")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(palette.fg)
                                .padding(.horizontal, 14)
                                .frame(height: 32)
                                .background(palette.chipFill, in: Capsule())
                                .contentShape(Capsule())
                        }
                        .buttonStyle(PressableStyle(pressedScale: 0.95))
                    }
                }
                .font(.system(size: 15)).frame(minHeight: 36).accessibilityHint(turn.error ?? "")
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
    @ScaledMetric(relativeTo: .body) private var size = 17.0

    var body: some View {
        Text(text)
            .font(.system(size: size))
            .foregroundStyle(primary ? palette.onPrimary : palette.fg)
            .lineSpacing(4)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(
                primary ? palette.primaryFill : palette.bubble,
                in: RoundedRectangle(cornerRadius: 20, style: .continuous)
            )
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.leading, 56)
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

private struct CopyMessageButton: View {
    let text: String

    @Environment(\.palette) private var palette
    @State private var didCopy = false

    var body: some View {
        Button {
            Clipboard.copy(text)
            didCopy = true
        } label: {
            Image(systemName: didCopy ? "checkmark" : "doc.on.doc")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(didCopy ? palette.success : palette.fgFaint)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.9))
        .padding(.leading, -9)
        .accessibilityLabel(didCopy ? "Copied" : "Copy message")
        .task(id: didCopy) {
            guard didCopy else { return }
            try? await Task.sleep(for: .seconds(1.6))
            if !Task.isCancelled { didCopy = false }
        }
    }
}
