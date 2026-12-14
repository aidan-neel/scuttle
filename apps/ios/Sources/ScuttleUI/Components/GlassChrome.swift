import ScuttleCore
import SwiftUI

struct GlassIconButton: View {
    let systemImage: String
    let accessibilityLabel: String
    var size: CGFloat = 40
    var tint: Color?
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: size * 0.4, weight: .semibold))
                .foregroundStyle(tint ?? palette.fg)
                .frame(width: size, height: size)
                .liquidGlass(in: Circle())
                .frame(width: 44, height: 44)
        }
        .buttonStyle(PressableStyle(pressedScale: 0.9))
        .accessibilityLabel(accessibilityLabel)
    }
}

struct EnvPill: View {
    @Environment(WorkspacePreferences.self) private var prefs
    let store: ScuttleStore
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                OnlineDot(online: store.activeEnvironment?.isOnline == true, size: 7)
                Text(store.activeEnvironment.map(prefs.name) ?? "No machine")
                    .font(.system(.subheadline, weight: .semibold))
                    .foregroundStyle(palette.fg)
                    .lineLimit(1)
                if let latency = latencyText {
                    Text("· \(latency)")
                        .font(.system(.caption).monospacedDigit())
                        .foregroundStyle(palette.fgSubtle)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(palette.fgFaint)
            }
            .padding(.leading, 10)
            .padding(.trailing, 13)
            .frame(minHeight: 36)
            .background(palette.chipFill, in: Capsule())
            .frame(minHeight: 44)
        }
        .buttonStyle(PressableStyle(pressedScale: 0.95))
        .accessibilityLabel("Switch machine, current \(store.activeEnvironment.map(prefs.name) ?? "none")")
    }

    private var latencyText: String? {
        guard let rtt = store.activeConnection?.transport.rttMs else { return nil }
        return Formatting.latencyMs(rtt).replacingOccurrences(of: "ms", with: " ms")
    }
}

struct OnlineDot: View {
    let online: Bool
    var size: CGFloat = 6
    @Environment(\.palette) private var palette

    var body: some View {
        Circle().fill(online ? palette.success : .clear)
            .overlay { Circle().strokeBorder(online ? .clear : palette.fgFaint, lineWidth: 1) }
            .frame(width: size, height: size)
            .accessibilityLabel(online ? "Online" : "Offline")
    }
}

extension TransportTelemetry {
    /// "Direct · 4ms", "Relay · 11ms", or the route state when there is no measurement yet.
    var chipText: String {
        let latency = rttMs.map { " · \(Formatting.latencyMs($0).replacingOccurrences(of: "ms", with: " ms"))" } ?? ""
        switch route {
        case .direct: return "Direct" + latency
        case .relay: return "Relay" + latency
        case .connecting: return "Connecting"
        case .offline: return "Offline"
        }
    }
}
