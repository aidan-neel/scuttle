import ScuttleCore
import SwiftUI

struct MachineRow: View {
    let environment: LinkedEnvironment
    let transport: TransportTelemetry?
    let isActive: Bool
    let autoPaired: Bool

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: glyph)
                .font(.system(size: 18))
                .foregroundStyle(offline ? palette.fgSubtle : palette.fg)
                .frame(width: 34, height: 34)
                .background(palette.edgeInk.opacity(0.06), in: RoundedRectangle(cornerRadius: 9, style: .continuous))

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(prefs.name(environment))
                        .font(.subheadline.weight(isActive ? .semibold : .medium))
                        .foregroundStyle(offline ? palette.fgMuted : palette.fg)
                    if isActive {
                        Image(systemName: "checkmark").font(.caption.bold()).foregroundStyle(palette.accentText)
                    }
                }
                HStack(spacing: 3) {
                    if autoPaired {
                        Image(systemName: "link").font(.system(size: 10)).foregroundStyle(palette.accentText)
                        Text("Auto-paired").font(.caption).foregroundStyle(palette.accentText)
                    } else {
                        Text(environment.hostname)
                    }
                    Text("· \(environment.osDisplayName)").fixedSize()
                }
                .font(.caption.monospaced()).foregroundStyle(palette.fgSubtle).minimumScaleFactor(0.85)
            }
            Spacer(minLength: 0)
            pill
        }
        .lineLimit(1)
        .padding(.leading, 12).padding(.trailing, 14).padding(.vertical, 10)
        .background(palette.canvas)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isActive ? .isSelected : [])
    }

    private var offline: Bool { !environment.isOnline || transport?.route == .offline }

    private var pill: some View {
        let direct = transport?.route == .direct && !offline
        let fill = direct ? palette.success.opacity(0.12) : palette.chipFill
        return HStack(spacing: 5) {
            if offline {
                OnlineDot(online: false)
                let seen = Formatting.relativeTime(environment.lastSeenAt)
                Text(seen == "—" || seen == "now" ? "Offline" : "Seen \(seen) ago")
            } else if transport?.route == .connecting || transport == nil {
                ActivitySpinner(size: 10)
                Text("Connecting")
            } else {
                OnlineDot(online: true)
                Text(transport?.chipText ?? "").foregroundStyle(direct ? palette.success : palette.fgMuted)
            }
        }
        .font(.caption.weight(.medium)).foregroundStyle(palette.fgSubtle)
        .padding(.horizontal, 9).frame(minHeight: 24).fixedSize()
        .background(offline ? .clear : fill, in: Capsule())
        .overlay { Capsule().strokeBorder(offline ? palette.edgeInk.opacity(0.10) : .clear, lineWidth: 1) }
    }

    private var glyph: String {
        switch environment.os {
        case "darwin": "macmini"
        case "win32": "pc"
        default: "server.rack"
        }
    }
}
