import ScuttleCore
import SwiftUI

struct BotRow: View {
    let agent: AgentItem
    let subtitle: String

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            BotIdenticonView(avatar: agent.avatar ?? BotAvatar(), size: 26, mood: mood)
                .padding(.top, 1)

            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(agent.name)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.fg)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    trailingStatus
                }
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(palette.fgMuted)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }

    private var isWorking: Bool {
        agent.status == "working"
    }

    private var mood: BotMood {
        switch agent.status {
        case "working": .working
        case "waiting", "needs-input": .waiting
        case "thinking": .thinking
        default: .idle
        }
    }

    @ViewBuilder
    private var trailingStatus: some View {
        if isWorking {
            HStack(spacing: 5) {
                ActivitySpinner(size: 11, lineWidth: 1.5)
                Text(workingText)
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(palette.accent)
            }
        } else {
            Text(Formatting.relativeTime(agent.updatedAt))
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(palette.fgFaint)
        }
    }

    private var workingText: String {
        guard let workers = agent.activeWorkers, workers > 0 else { return "Working" }
        return "Working · \(workers)"
    }
}

struct ThreadRow: View {
    let thread: ThreadItem

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            statusIndicator
                .frame(width: 12, height: 20)

            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(thread.title)
                        .font(.system(size: 15, weight: thread.status.isNeedsInput ? .semibold : .medium))
                        .foregroundStyle(palette.fg)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    if thread.pinnedAt != nil {
                        Image(systemName: "pin.fill")
                            .font(.system(size: 9))
                            .foregroundStyle(palette.fgFaint)
                    }
                    Text(Formatting.relativeTime(thread.updatedAt))
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(palette.fgFaint)
                }

                HStack(spacing: 8) {
                    if thread.status.isNeedsInput {
                        NeedsInputTag()
                    }
                    Text("\(thread.projectName) · \(thread.branch)")
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(palette.fgFaint)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var statusIndicator: some View {
        switch thread.status {
        case .running:
            ActivitySpinner(size: 10, lineWidth: 1.5)
        case .needsInput:
            StatusDot(color: palette.warning)
        case .error:
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 9))
                .foregroundStyle(palette.warning)
        case .idle:
            Circle()
                .strokeBorder(palette.fgFaint.opacity(0.7), lineWidth: 1)
                .frame(width: 6, height: 6)
        }
    }
}

struct NeedsInputTag: View {
    @Environment(\.palette) private var palette

    var body: some View {
        Text("Needs input")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(palette.warning)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(palette.warning.opacity(0.12), in: RoundedRectangle(cornerRadius: 5, style: .continuous))
    }
}

struct InboxEmptyState: View {
    let title: String
    let message: String
    var actionTitle: String?
    var action: (() -> Void)?

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 10) {
            ScuttleMarkView(size: 28, color: palette.fgFaint)
                .padding(.bottom, 4)
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(palette.fg)
            Text(message)
                .font(.system(size: 13))
                .foregroundStyle(palette.fgMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(SecondaryButtonStyle())
                    .frame(width: 180)
                    .padding(.top, 6)
            }
        }
        .padding(.horizontal, 40)
        .padding(.vertical, 48)
        .frame(maxWidth: .infinity)
    }
}
