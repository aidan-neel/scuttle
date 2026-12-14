import ScuttleCore
import SwiftUI

/// A compact readout of interaction latency, shown when the Performance HUD preference is on.
struct PerfHudPill: View {
    let perf: PerfHudSnapshot

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(isFast ? palette.success : palette.warning)
                .frame(width: 5, height: 5)
            metric("last", perf.lastInteractionMs)
            metric("p95", perf.p95InteractionMs)
            Text("ws \(perf.activeWsConnections)")
        }
        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
        .foregroundStyle(palette.fgMuted)
        .padding(.horizontal, 10)
        .frame(height: 24)
        .background(palette.panel, in: Capsule())
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Performance: p95 \(Formatting.latencyMs(perf.p95InteractionMs))")
    }

    private var isFast: Bool {
        (perf.p95InteractionMs ?? 0) < 30
    }

    private func metric(_ label: String, _ value: Double?) -> some View {
        HStack(spacing: 3) {
            Text(label).foregroundStyle(palette.fgSubtle)
            Text(Formatting.latencyMs(value)).foregroundStyle(palette.fg)
        }
    }
}
