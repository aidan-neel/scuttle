import ScuttleCore
import SwiftUI

struct TokenTypeBarView: View {
    let totals: UsageTotals
    let palette: ScuttlePalette

    var body: some View {
        let total = max(1, totals.processedTokens)
        let cacheDenom = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens
        let hitPct = cacheDenom > 0 ? (totals.cacheReadTokens / cacheDenom) * 100 : 0
        let segments: [(String, Double, Color)] = [
            ("Input", totals.inputTokens, palette.tokenInputColor),
            ("Cache read", totals.cacheReadTokens, palette.tokenCacheReadColor),
            ("Cache write", totals.cacheWriteTokens, palette.tokenCacheWriteColor),
            ("Output", totals.outputTokens, palette.tokenOutputColor),
        ]

        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Tokens by type").font(.geist(.caption)).foregroundStyle(palette.fgMuted)
                Spacer()
                if cacheDenom > 0 {
                    Text(String(format: "%.1f%% cache hit", hitPct))
                        .font(.geist(.caption).monospacedDigit())
                        .foregroundStyle(palette.fgSubtle)
                }
            }
            GeometryReader { geo in
                HStack(spacing: 1.5) {
                    ForEach(Array(segments.enumerated()), id: \.offset) { _, seg in
                        if seg.1 > 0 {
                            let width = max(4, (geo.size.width - 6) * (seg.1 / total))
                            RoundedRectangle(cornerRadius: 1.5).fill(seg.2).frame(width: width)
                        }
                    }
                }
            }
            .frame(height: 7)
            .background(palette.edge, in: Capsule())

            HStack(spacing: 12) {
                ForEach(Array(segments.enumerated()), id: \.offset) { _, seg in
                    HStack(spacing: 4) {
                        RoundedRectangle(cornerRadius: 1.5).fill(seg.2).frame(width: 6, height: 6)
                        Text("\(seg.0) \(formatCompactTokens(seg.1))")
                            .font(.geist(.caption2).monospacedDigit())
                            .foregroundStyle(palette.fgSubtle)
                            .lineLimit(1)
                    }
                }
            }
            .minimumScaleFactor(0.8)
        }
    }
}

struct UsageAreaChartView: View {
    let series: [UsageTimePoint]
    let providers: [String]
    let palette: ScuttlePalette

    var body: some View {
        let kinds = providers.isEmpty ? ["claude"] : Array(providers.prefix(4))
        let peak = max(1, computePeak(kinds: kinds))
        VStack(spacing: 4) {
            Canvas { ctx, size in
                let padL: CGFloat = 34
                let padR: CGFloat = 6
                let padT: CGFloat = 8
                let padB: CGFloat = 6
                let plotW = max(1, size.width - padL - padR)
                let plotH = max(1, size.height - padT - padB)
                let baseY = padT + plotH

                for step in 0...2 {
                    let frac = CGFloat(step) / 2
                    let y = baseY - frac * plotH
                    var grid = Path()
                    grid.move(to: CGPoint(x: padL, y: y))
                    grid.addLine(to: CGPoint(x: size.width - padR, y: y))
                    ctx.stroke(grid, with: .color(palette.edge.opacity(step == 0 ? 1.2 : 0.6)), lineWidth: 0.75)

                    let val = peak * Double(frac)
                    let label = Text(formatCompactTokens(val)).font(.geist(size: 9.5).monospacedDigit()).foregroundStyle(palette.fgFaint)
                    ctx.draw(label, at: CGPoint(x: padL - 6, y: y), anchor: .trailing)
                }

                for kind in kinds.reversed() {
                    let pts = series.enumerated().map { idx, point -> CGPoint in
                        let val = point.byProvider?.first { $0.providerKind == kind }?.processedTokens
                            ?? (kinds.count == 1 ? point.processedTokens : 0)
                        let x = series.count <= 1 ? padL + plotW / 2 : padL + (CGFloat(idx) / CGFloat(series.count - 1)) * plotW
                        let y = baseY - CGFloat(max(0, val) / peak) * plotH
                        return CGPoint(x: x, y: y)
                    }
                    let line = monotonePath(pts, minY: padT, maxY: baseY)
                    var area = line
                    if let first = pts.first, let last = pts.last {
                        area.addLine(to: CGPoint(x: last.x, y: baseY))
                        area.addLine(to: CGPoint(x: first.x, y: baseY))
                        area.closeSubpath()
                    }
                    let color = palette.usageProviderColor(kind)
                    ctx.fill(
                        area,
                        with: .linearGradient(
                            Gradient(colors: [color.opacity(0.28), color.opacity(0.02)]),
                            startPoint: CGPoint(x: 0, y: padT),
                            endPoint: CGPoint(x: 0, y: baseY)
                        )
                    )
                    ctx.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: 1.75, lineCap: .round, lineJoin: .round))
                }
            }

            HStack {
                if let first = series.first { Text(first.label) }
                Spacer()
                if series.count > 2 { Text(series[series.count / 2].label) }
                Spacer()
                if let last = series.last, series.count > 1 { Text(last.label) }
            }
            .font(.geist(size: 10).monospacedDigit())
            .foregroundStyle(palette.fgFaint)
            .padding(.leading, 34)
        }
    }

    private func computePeak(kinds: [String]) -> Double {
        var peak: Double = 0
        for point in series {
            if let by = point.byProvider, !by.isEmpty {
                for kind in kinds {
                    if let v = by.first(where: { $0.providerKind == kind })?.processedTokens {
                        peak = max(peak, v)
                    }
                }
            } else {
                peak = max(peak, point.processedTokens)
            }
        }
        return peak
    }

    private func monotonePath(_ pts: [CGPoint], minY: CGFloat, maxY: CGFloat) -> Path {
        var path = Path()
        guard let first = pts.first else { return path }
        path.move(to: first)
        guard pts.count > 1 else { return path }
        let n = pts.count
        var dx = [CGFloat](repeating: 0, count: n - 1)
        var m = [CGFloat](repeating: 0, count: n - 1)
        for i in 0..<(n - 1) {
            dx[i] = pts[i + 1].x - pts[i].x
            m[i] = dx[i] != 0 ? (pts[i + 1].y - pts[i].y) / dx[i] : 0
        }
        var t = [CGFloat](repeating: 0, count: n)
        t[0] = m[0]
        t[n - 1] = m[n - 2]
        if n > 2 {
            for i in 1..<(n - 1) {
                t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2
            }
        }
        for i in 0..<(n - 1) {
            if abs(m[i]) < 1e-6 { t[i] = 0; t[i + 1] = 0; continue }
            let a = t[i] / m[i], b = t[i + 1] / m[i]
            let s = a * a + b * b
            if s > 9 {
                let tau = 3 / sqrt(s)
                t[i] = tau * a * m[i]
                t[i + 1] = tau * b * m[i]
            }
        }
        for i in 0..<(n - 1) {
            let p0 = pts[i], p1 = pts[i + 1], h = dx[i]
            let c1 = CGPoint(x: p0.x + h / 3, y: min(maxY, max(minY, p0.y + t[i] * h / 3)))
            let c2 = CGPoint(x: p1.x - h / 3, y: min(maxY, max(minY, p1.y - t[i + 1] * h / 3)))
            path.addCurve(to: p1, control1: c1, control2: c2)
        }
        return path
    }
}

func formatCompactTokens(_ count: Double) -> String {
    if count >= 1_000_000 { return String(format: "%.1fM", count / 1_000_000) }
    if count >= 1_000 { return String(format: "%.1fK", count / 1_000) }
    return "\(Int(count))"
}
