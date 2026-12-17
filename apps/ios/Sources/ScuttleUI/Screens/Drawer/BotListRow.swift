import ScuttleCore
import SwiftUI

struct BotListRow: View {
    let store: ScuttleStore
    let entry: UnifiedBot
    let selected: Bool
    let profile: () -> Void
    let onDelete: () -> Void
    let open: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: entry.bot.threadId == nil ? profile : open) {
            HStack(spacing: 12) {
                BotIdenticonView(avatar: entry.bot.avatar ?? BotAvatar(), size: 40, mood: mood)
                VStack(alignment: .leading, spacing: 1) {
                    Text(entry.bot.name)
                        .font(.geist(size: 18, weight: .medium))
                        .foregroundStyle(palette.fg)
                    subtitle
                        .font(.geist(size: 15.5))
                    if let machine = entry.machineName, !entry.machineOnline {
                        Text("\(machine) · Offline")
                            .font(.geist(size: 12.5))
                            .foregroundStyle(palette.fgFaint)
                    }
                }
                .lineLimit(1)
                Spacer(minLength: 6)
                if entry.bot.pinned == true {
                    ScuttleIcon(.pinSolid, size: 13)
                        .foregroundStyle(palette.fgSubtle)
                        .accessibilityLabel("Pinned")
                }
                indicator
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
            .background(selected ? palette.panel : .clear, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay {
                if selected {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(palette.edge, lineWidth: 1)
                }
            }
        }
        .buttonStyle(RowButtonStyle(navigates: true))
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityValue(statusDescription)
        .drawerMenuShape()
        .modifier(BotActions(store: store, entry: entry, profile: profile, onDelete: onDelete))
        .padding(.horizontal, 12)
        .swipeActions(edge: .leading) {
            let pinned = entry.bot.pinned == true
            Button(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") {
                Task {
                    try? await store.updateAgent(id: entry.bot.id, pinned: !pinned, environmentId: entry.envId)
                }
            }
            .tint(palette.accent)
        }
    }

    private var mood: BotMood {
        switch entry.activity {
        case .needsInput: return .waiting
        case .working: return .working
        case .error: return .error
        case .idle: return .idle
        }
    }

    private var statusDescription: String {
        switch entry.activity {
        case .needsInput(let count):
            return count > 1 ? "Needs you, \(count) waiting" : "Needs you"
        case .working(let count):
            return count > 0 ? "Working, \(count) active workers" : "Working"
        case .error:
            return "Failed"
        case .idle:
            return entry.unread ? "Done, unread" : ""
        }
    }

    @ViewBuilder private var indicator: some View {
        switch entry.activity {
        case .needsInput:
            Circle().fill(palette.warning).frame(width: 7, height: 7)
        case .working:
            WorkingDot()
        case .error:
            Circle().fill(palette.danger).frame(width: 7, height: 7)
        case .idle:
            if entry.unread {
                Circle().fill(palette.accent).frame(width: 7, height: 7)
            }
        }
    }

    @ViewBuilder private var subtitle: some View {
        switch entry.activity {
        case .needsInput(let count):
            HStack(spacing: 4) {
                ScuttleIcon(.questionCircle, size: 16)
                Text(count > 1 ? "Needs you · \(count)" : "Needs you")
            }
            .foregroundStyle(palette.warning)
        case .working(let count):
            HStack(spacing: 5) {
                Text(count > 0 ? "Working · \(count) \(count == 1 ? "worker" : "workers")" : "Working")
            }
            .foregroundStyle(palette.accentText)
        case .error:
            HStack(spacing: 4) {
                ScuttleIcon(.dangerCircle, size: 16)
                Text("Failed")
            }
            .foregroundStyle(palette.danger)
        case .idle:
            idleSubtitle
        }
    }

    @ViewBuilder private var idleSubtitle: some View {
        if let summary = entry.bot.lastSummary, !summary.isEmpty {
            Text(InlineMarkdown.botPreview(summary, palette: palette)).foregroundStyle(palette.fgSubtle)
        } else if let purpose = entry.bot.purpose, !purpose.isEmpty {
            Text(purpose).foregroundStyle(palette.fgSubtle)
        } else if let role = entry.bot.role, !role.isEmpty {
            Text(role).foregroundStyle(palette.fgSubtle)
        } else if let project = entry.bot.projectName, !project.isEmpty {
            Text(project).foregroundStyle(palette.fgSubtle)
        } else {
            Text(entry.thread?.title ?? "Ready").foregroundStyle(palette.fgSubtle)
        }
    }
}
