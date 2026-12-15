import ScuttleCore
import SwiftUI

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

extension ScuttleStore {
    func routeLabel(for env: LinkedEnvironment) -> String {
        guard env.isOnline else { return "Offline" }
        guard let transport = connections[env.id]?.transport else { return "Connecting" }
        guard transport.route == .offline else { return transport.chipText }
        return env.relayConnected == false ? "No relay" : "Unreachable"
    }
}
