import ScuttleCore
import SwiftUI

struct MachineRow: View {
    let environment: LinkedEnvironment
    let transport: TransportTelemetry?
    var onReconnect: (() -> Void)? = nil

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            ScuttleIcon(glyph, size: 22)
                .foregroundStyle(palette.fgMuted)
                .frame(width: 34, height: 34)
                .background(palette.chipFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(prefs.name(environment))
                        .font(.geist(.subheadline, weight: .medium))
                        .foregroundStyle(offline ? palette.fgMuted : palette.fg)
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
            HStack(spacing: 8) {
                pill
                if let onReconnect, offline || transport?.route == .offline {
                    Button(action: onReconnect) {
                        Text("Reconnect")
                            .font(.geist(.caption, weight: .semibold))
                            .padding(.horizontal, 10)
                            .frame(minHeight: 32)
                            .foregroundStyle(palette.accentText)
                            .background(palette.chipFill, in: Capsule())
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressableStyle(pressedScale: 0.95))
                }
            }
        }
        .lineLimit(1)
        .padding(.leading, 12).padding(.trailing, 14).padding(.vertical, 13)
        .contentShape(Rectangle())
        .accessibilityElement(children: .contain)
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
