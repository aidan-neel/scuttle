import ScuttleCore
import SwiftUI

struct MachineRow: View {
    let environment: LinkedEnvironment
    let transport: TransportTelemetry?
    let isActive: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: glyph)
                .font(.system(size: 16, weight: .regular))
                .foregroundStyle(environment.isOnline ? palette.fg : palette.fgFaint)
                .frame(width: 36, height: 36)
                .background(palette.fg.opacity(0.06), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .strokeBorder(palette.hairline, lineWidth: 0.5)
                }

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(environment.name)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(environment.isOnline ? palette.fg : palette.fgMuted)
                        .lineLimit(1)
                    if environment.isOnline {
                        StatusDot(color: palette.success)
                    }
                }
                HStack(spacing: 4) {
                    Text(environment.hostname)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Text("· \(environment.osDisplayName)")
                        .fixedSize()
                }
                .font(.system(size: 11.5, design: .monospaced))
                .foregroundStyle(palette.fgFaint)
            }

            Spacer(minLength: 8)

            ChipLabel(text: chipText)
            Image(systemName: "checkmark")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(palette.accent)
                .opacity(isActive ? 1 : 0)
                .accessibilityHidden(!isActive)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isActive ? .isSelected : [])
    }

    private var glyph: String {
        switch environment.os {
        case "darwin": "macmini"
        case "win32": "desktopcomputer"
        case "linux": "server.rack"
        default: "network"
        }
    }

    private var chipText: String {
        guard environment.isOnline else {
            let seen = Formatting.relativeTime(environment.lastSeenAt)
            return seen == "—" ? "Offline" : "Seen \(seen)"
        }
        return transport?.chipText ?? "Online"
    }
}

/// A short capsule action under a screen title, such as "Pair Machine".
struct ActionPill: View {
    let title: String
    let systemImage: String
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(palette.fg)
                .padding(.horizontal, 13)
                .frame(height: 32)
                .background(palette.raised, in: Capsule())
                .overlay { Capsule().strokeBorder(palette.edge, lineWidth: 0.5) }
        }
        .buttonStyle(PressableStyle())
    }
}
