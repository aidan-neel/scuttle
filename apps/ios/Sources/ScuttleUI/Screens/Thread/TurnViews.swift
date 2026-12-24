import ScuttleCore
import SwiftUI

struct TurnView: View, Equatable {
    nonisolated static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.turn == rhs.turn && lhs.isBotThread == rhs.isBotThread && lhs.workerTitle == rhs.workerTitle
            && lhs.streaming == rhs.streaming && lhs.sent == rhs.sent && lhs.isLatestTurn == rhs.isLatestTurn
    }

    let store: ScuttleStore
    let turn: ThreadTurn
    let uploads: [AttachmentUpload]
    let isBotThread: Bool
    let sent: Date?
    let workerTitle: String?
    let streaming: StreamingState?
    let isLatestTurn: Bool
    let onRespond: (PendingApproval, RespondApprovalPayload) -> Void
    let retry: () -> Void

    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let workerTitle, turn.userMessage.hasPrefix("You are a delegated worker ") {
                DisclosureGroup {
                    Text(turn.userMessage)
                        .font(.geist(size: 16))
                        .foregroundStyle(palette.fgMuted)
                        .lineSpacing(3)
                        .textSelection(.enabled)
                } label: {
                    Text(workerTitle)
                        .font(.geist(size: 18, weight: .medium))
                        .foregroundStyle(palette.fg)
                        .frame(minHeight: 44)
                }
                .tint(palette.fgSubtle)
                .accessibilityHint("Shows the full worker instructions")
            } else if !isInternal && hasMessage {
                UserBubble(
                    store: store, text: turn.userMessage, uploads: uploads,
                    files: turn.attachments ?? [], primary: isBotThread, sent: sent)
            }

            VStack(alignment: .leading, spacing: 0) {
                WorkProgressView(
                    turn: turn, thinkingText: thinkingText, running: isRunning,
                    bot: isBotThread, replied: !assistantText.isEmpty, localSend: sent != nil,
                    hasPendingApproval: !pendingApprovals.isEmpty)

                if turn.origin != "bounce" {
                    DeliveredReply(input: replyInput, bubbles: isBotThread)
                } else if let note = turn.userNote {
                    DeliveredReply(
                        input: ReplyInput(text: note, status: turn.status, boundary: nil),
                        bubbles: isBotThread)
                }
            }
            .transition(responseTransition)

            if let environment = store.activeEnvironmentId {
                ForEach(turn.assistantAttachments ?? []) { file in
                    VStack(alignment: .leading, spacing: 6) {
                        AttachmentPreview(
                            id: "\(environment)/\(file.id)", name: file.name,
                            size: file.formattedSize, image: file.isImage
                        ) {
                            try await store.attachmentData(file.id, environmentId: environment)
                        }

                        if let caption = file.caption, !caption.isEmpty {
                            Text(verbatim: caption)
                                .font(.geist(size: 14))
                                .foregroundStyle(palette.fgMuted)
                        }
                    }
                }
            }

            ForEach(pendingApprovals) { approval in
                if approval.prompts.isEmpty {
                    ApprovalBanner(approval: approval) { onRespond(approval, RespondApprovalPayload(optionId: $0)) }
                } else {
                    QuestionCard(approval: approval) { onRespond(approval, $0) }
                        .transition(responseTransition)
                }
            }

            if turn.error != nil || turn.status == "failed" {
                HStack(spacing: 10) {
                    Label(turn.error ?? "Turn failed", icon: .dangerCircle).foregroundStyle(palette.danger)
                    Spacer()
                    if !isInternal {
                        Button(action: retry) {
                            Text("Retry")
                                .font(.geist(size: 15, weight: .semibold))
                                .foregroundStyle(palette.fg)
                                .padding(.horizontal, 14)
                                .frame(minHeight: 32)
                                .background(palette.chipFill, in: Capsule())
                                .contentShape(Capsule())
                        }
                        .buttonStyle(PressableStyle(pressedScale: 0.95))
                    }
                }
                .font(.geist(size: 16)).frame(minHeight: 36).accessibilityHint(turn.error ?? "")
            }
        }
        .animation(reduced || snapshot ? nil : Motion.gentle, value: pendingApprovals)
    }

    private var pendingApprovals: [PendingApproval] {
        guard isLatestTurn, turn.status == "running" else { return [] }
        return turn.approvals.filter(\.isPending)
    }

    private var responseTransition: AnyTransition {
        guard !reduced, !snapshot else { return .identity }

        return .asymmetric(
            insertion: .opacity.animation(.easeOut(duration: 0.17).delay(0.10)),
            removal: .opacity.animation(.easeOut(duration: 0.10)))
    }

    private var replyInput: ReplyInput {
        let boundary: ReplyBoundary?
        if let approval = pendingApprovals.first {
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

    private var hasMessage: Bool {
        !turn.userMessage.isEmpty || !uploads.isEmpty || turn.attachments?.isEmpty == false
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
    let store: ScuttleStore
    let text: String
    let uploads: [AttachmentUpload]
    var files: [ThreadAttachment] = []
    var primary: Bool = false
    var sent: Date?

    @Environment(\.entityKeys) private var keys

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            if !uploads.isEmpty || !files.isEmpty {
                ViewThatFits(in: .horizontal) {
                    attachments
                    ScrollView(.horizontal) { attachments }.defaultScrollAnchor(.trailing)
                }
            }

            if !text.isEmpty {
                let runs = MarkdownInline.parse(text, keys: keys, userMessage: true)
                Text(InlineMarkdown.attributed(runs, palette: palette, size: 17.5))
                    .tint(primary ? palette.onPrimary : palette.accentText)
                    .font(.geist(size: 17.5))
                    .foregroundStyle(primary ? palette.onPrimary : palette.fg)
                    .lineSpacing(4)
                    .padding(.horizontal, primary ? 10 : 12)
                    .padding(.vertical, primary ? 6 : 8)
                    .background(
                        primary ? palette.primaryFill : palette.bubble,
                        in: RoundedRectangle(cornerRadius: primary ? 16 : 14, style: .continuous)
                    )
                    .fixedSize(horizontal: false, vertical: true)
                    .messageMenu(text)
            }
        }
        .modifier(SendMotion(sent: sent))
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 56)
    }

    private var attachments: some View {
        HStack(spacing: 6) {
            if !uploads.isEmpty {
                ForEach(uploads) { file in
                    AttachmentPreview(
                        id: file.id.uuidString, name: file.name, size: file.formattedSize,
                        image: file.isImage, compact: true
                    ) { file.data }
                }
            } else {
                ForEach(Array(files.enumerated()), id: \.offset) { _, file in
                    if let id = file.id, let environment = store.activeEnvironmentId {
                        AttachmentPreview(
                            id: "\(environment)/\(id)", name: file.name, size: file.formattedSize,
                            image: file.isImage, compact: true
                        ) {
                            try await store.attachmentData(id, environmentId: environment)
                        }
                    } else if let content = file.content {
                        AttachmentPreview(
                            id: file.name, name: file.name, size: file.formattedSize, image: false
                        ) { Data(content.utf8) }
                    } else {
                        FileLabel(name: file.name, size: file.formattedSize ?? file.path)
                    }
                }
            }
        }
    }
}

struct StreamingTurnView: View {
    let streaming: StreamingState
    let isBotThread: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            StartingWorkLine(bot: isBotThread)
            DeliveredReply(input: ReplyInput(text: streaming.assistantText, status: "running"), bubbles: isBotThread)
        }
    }
}
