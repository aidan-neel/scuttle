import ScuttleCore
import SwiftUI

struct GlassIconButton: View {
    let systemImage: String
    let accessibilityLabel: String
    var size: CGFloat = 38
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
        }
        .buttonStyle(PressableStyle(pressedScale: 0.9))
        .accessibilityLabel(accessibilityLabel)
    }
}

/// The active machine as a glass capsule: online dot, name, round-trip time, and a chevron
/// that opens the environment switcher.
struct EnvironmentCapsule: View {
    let store: ScuttleStore
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                StatusDot(color: ConnectionTone(store: store).color(in: palette))
                Text(store.activeEnvironment?.name ?? "No machine")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(palette.fg)
                    .lineLimit(1)
                if let latency = latencyText {
                    Text("· \(latency)")
                        .font(.system(size: 13, weight: .medium).monospacedDigit())
                        .foregroundStyle(palette.fgFaint)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(palette.fgFaint)
            }
            .padding(.leading, 10)
            .padding(.trailing, 13)
            .frame(height: 38)
            .liquidGlass(in: Capsule())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.95))
        .accessibilityLabel("Switch machine, current \(store.activeEnvironment?.name ?? "none")")
    }

    private var latencyText: String? {
        guard let rtt = store.activeConnection?.transport.rttMs else { return nil }
        return Formatting.latencyMs(rtt)
    }
}

/// Floating chrome over scrolling content. The scrim fades the canvas in behind the bar so
/// rows never collide with the glass.
struct ChromeTopBar<Leading: View, Trailing: View>: View {
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var trailing: () -> Trailing

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            leading()
            Spacer(minLength: 8)
            trailing()
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background {
            LinearGradient(
                stops: [
                    .init(color: palette.canvas, location: 0),
                    .init(color: palette.canvas.opacity(0.92), location: 0.55),
                    .init(color: palette.canvas.opacity(0), location: 1),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
        }
    }
}

enum ConnectionTone {
    case online, connecting, offline

    @MainActor
    init(store: ScuttleStore) {
        guard let environment = store.activeEnvironment else {
            self = .offline
            return
        }
        self.init(environment: environment, route: store.connections[environment.id]?.transport.route)
    }

    init(environment: LinkedEnvironment, route: TransportRouteKind?) {
        guard environment.isOnline else {
            self = .offline
            return
        }
        switch route {
        case .direct, .relay, nil: self = .online
        case .connecting: self = .connecting
        case .offline: self = .offline
        }
    }

    func color(in palette: ScuttlePalette) -> Color {
        switch self {
        case .online: palette.success
        case .connecting: palette.warning
        case .offline: palette.fgFaint
        }
    }
}

extension TransportTelemetry {
    /// "Direct · 4ms", "Relay · 11ms", or the route state when there is no measurement yet.
    var chipText: String {
        let latency = rttMs.map { " · \(Formatting.latencyMs($0))" } ?? ""
        switch route {
        case .direct: return "Direct" + latency
        case .relay: return "Relay" + latency
        case .connecting: return "Connecting"
        case .offline: return "Offline"
        }
    }
}
