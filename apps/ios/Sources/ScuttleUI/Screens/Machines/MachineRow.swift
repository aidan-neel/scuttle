import ScuttleCore
import SwiftUI

struct MachineRow: View {
    let environment: LinkedEnvironment
    let transport: TransportTelemetry?
    let isActive: Bool

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            ScuttleIcon(glyph, size: 22)
                .foregroundStyle(isActive ? palette.accentText : palette.fgMuted)
                .frame(width: 34, height: 34)
                .background(isActive ? palette.accent.opacity(0.14) : palette.chipFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(prefs.name(environment))
                        .font(.geist(.subheadline, weight: isActive ? .semibold : .medium))
                        .foregroundStyle(offline ? palette.fgMuted : palette.fg)
                    if isActive {
                        ScuttleIcon(.check, size: 16).foregroundStyle(palette.accentText)
                    }
                }
                HStack(spacing: 3) {
                    if environment.hostname.caseInsensitiveCompare(prefs.name(environment)) != .orderedSame {
                        Text(environment.hostname)
                        Text("·")
                    }
                    Text(environment.osDisplayName).fixedSize()
                }
                .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).minimumScaleFactor(0.85)
            }
            Spacer(minLength: 0)
            pill
        }
        .lineLimit(1)
        .padding(.leading, 12).padding(.trailing, 14).padding(.vertical, 13)
        .background(isActive ? palette.accent.opacity(0.055) : .clear)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isActive ? .isSelected : [])
    }

    private var offline: Bool { !environment.isOnline }

    private var pill: some View {
        HStack(spacing: 6) {
            if offline {
                OnlineDot(online: false)
                Text("Offline")
            } else if transport?.route == .offline {
                Circle().fill(palette.warning).frame(width: 6, height: 6)
                Text(environment.relayConnected == false ? "No relay" : "Unreachable")
                    .foregroundStyle(palette.warning)
            } else if transport?.route == .connecting || transport == nil {
                ActivitySpinner(size: 10)
                Text("Connecting")
            } else {
                OnlineDot(online: true)
                Text(transport?.route == .direct ? "Direct" : "Relay")
            }
        }
        .font(.geist(.footnote, weight: .medium))
        .foregroundStyle(offline ? palette.fgSubtle : palette.fgMuted)
        .fixedSize()
        .accessibilityHint(transport?.chipText ?? "")
    }

    private var glyph: MynaIcon {
        switch environment.os {
        case "darwin": .box
        case "win32": .monitor
        default: .servers
        }
    }
}
