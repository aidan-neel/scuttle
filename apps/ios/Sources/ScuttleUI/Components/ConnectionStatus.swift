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
