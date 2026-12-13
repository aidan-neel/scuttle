import ScuttleCore
import SwiftUI

/// The crew a lead bot dispatched: one row per worker, each expanding to its terminal output.
struct WorkerList: View {
    let activities: [ActivityItem]

    @Environment(\.palette) private var palette
    @State private var expansion: [String: Bool] = [:]

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        VStack(spacing: 0) {
            ForEach(Array(activities.enumerated()), id: \.element.id) { index, activity in
                if index > 0 {
                    Hairline()
                }
                WorkerRow(
                    activity: activity,
                    avatar: .worker(at: index),
                    isExpanded: isExpanded(activity, index: index)
                ) {
                    withAnimation(Motion.gentle) {
                        expansion[activity.id] = !isExpanded(activity, index: index)
                    }
                }
            }
        }
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
        .clipShape(shape)
    }

    /// The first worker with output starts open so its result is visible without a tap.
    private func isExpanded(_ activity: ActivityItem, index: Int) -> Bool {
        expansion[activity.id] ?? (index == 0 && activity.detail != nil)
    }
}

private struct WorkerRow: View {
    let activity: ActivityItem
    let avatar: BotAvatar
    let isExpanded: Bool
    let onToggle: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: onToggle) {
                HStack(spacing: 9) {
                    BotIdenticonView(avatar: avatar, size: 16, mood: isRunning ? .working : .idle)
                    if let tag = parsed.tag {
                        Text(tag)
                            .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(palette.accent)
                    }
                    Text(parsed.title)
                        .font(.system(size: 13.5))
                        .foregroundStyle(palette.fg)
                        .lineLimit(1)
                    Spacer(minLength: 6)
                    status
                }
                .padding(.horizontal, 12)
                .frame(minHeight: 42)
            }
            .buttonStyle(RowButtonStyle())
            .disabled(activity.detail == nil)
            .accessibilityValue(isExpanded ? "Expanded" : "Collapsed")

            if isExpanded, let detail = activity.detail {
                TerminalBlock(text: detail)
                    .padding(.horizontal, 10)
                    .padding(.bottom, 10)
                    .transition(.opacity)
            }
        }
    }

    private var isRunning: Bool {
        activity.status == "running"
    }

    private var parsed: (tag: String?, title: String) {
        let parts = activity.label.components(separatedBy: " · ")
        guard parts.count > 1, let first = parts.first, first.contains("-"), first == first.uppercased() else {
            return (nil, activity.label)
        }
        return (first, parts.dropFirst().joined(separator: " · "))
    }

    @ViewBuilder
    private var status: some View {
        switch activity.status {
        case "running":
            HStack(spacing: 5) {
                Text(activity.activeLabel)
                    .font(.system(size: 12))
                    .foregroundStyle(palette.fgFaint)
                    .lineLimit(1)
                ActivitySpinner(size: 10, lineWidth: 1.4)
            }
            .frame(maxWidth: 110, alignment: .trailing)
        case "failed", "error":
            Text("Failed")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(palette.warning)
        default:
            HStack(spacing: 5) {
                if let duration = activity.durationMs {
                    Text(Self.durationText(duration))
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(palette.fgFaint)
                }
                Image(systemName: "checkmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(palette.success)
            }
        }
    }

    static func durationText(_ ms: Double) -> String {
        ms < 1000 ? "\(Int(ms))ms" : String(format: "%.1fs", ms / 1000)
    }
}

struct TerminalBlock: View {
    let text: String

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(text.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, line in
                terminalLine(String(line))
            }
        }
        .font(.system(size: 11.5, design: .monospaced))
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.recessed, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(palette.hairline, lineWidth: 0.5)
        }
    }

    private func terminalLine(_ line: String) -> some View {
        let isPass = line.hasPrefix("✓")
        let output = isPass ? String(line.dropFirst()).trimmingCharacters(in: .whitespaces) : line

        return HStack(alignment: .firstTextBaseline, spacing: 6) {
            if isPass {
                Text("✓").foregroundStyle(palette.success)
            }
            Text(output)
                .foregroundStyle(palette.fgMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A permission request from the agent: amber rule, the exact command, and the choices.
struct ApprovalCard: View {
    let approval: PendingApproval
    let onRespond: (String) -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)

        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: "hand.raised.fill")
                    .font(.system(size: 12))
                    .foregroundStyle(palette.warning)
                Text(approval.title)
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(palette.fg)
                Spacer(minLength: 0)
                Text("Needs input")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(palette.warning)
            }

            if let description = approval.description {
                Text(description)
                    .font(.system(size: 13))
                    .foregroundStyle(palette.fgMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }

            if let command = approval.command {
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Text("$").foregroundStyle(palette.fgFaint)
                    Text(command)
                        .foregroundStyle(palette.fg)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .font(.system(size: 12, design: .monospaced))
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.recessed, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if approval.isPending {
                HStack(spacing: 10) {
                    ForEach(orderedOptions) { option in
                        optionButton(option)
                    }
                }
            } else {
                Label(resolvedText, systemImage: "checkmark")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
            }
        }
        .padding(14)
        .background(palette.panel, in: shape)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(palette.warning)
                .frame(height: 2)
        }
        .clipShape(shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    private var orderedOptions: [ApprovalOption] {
        approval.options.filter(Self.isDecline) + approval.options.filter { !Self.isDecline($0) }
    }

    @ViewBuilder
    private func optionButton(_ option: ApprovalOption) -> some View {
        if Self.isDecline(option) {
            Button(option.label) { onRespond(option.id) }
                .buttonStyle(SecondaryButtonStyle())
        } else {
            Button(option.label) { onRespond(option.id) }
                .buttonStyle(PrimaryButtonStyle())
        }
    }

    private var resolvedText: String {
        let chosen = approval.options.first { $0.id == approval.selectedOptionId }
        return chosen.map { "\($0.label) · resolved" } ?? "Resolved"
    }

    private static func isDecline(_ option: ApprovalOption) -> Bool {
        let id = option.id.lowercased()
        return id.contains("deny") || id.contains("reject") || id.contains("decline")
    }
}
