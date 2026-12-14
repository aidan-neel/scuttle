import SwiftUI

struct ProviderBrandMark: View {
    let kind: String
    var size: CGFloat = 18

    @Environment(\.palette) private var palette

    var body: some View {
        switch kind.lowercased() {
        case "claude":
            claudeMark
        case "antigravity":
            antigravityMark
        case "codex":
            codexMark
        case "opencode":
            opencodeMark
        case "muse":
            museMark
        default:
            Image(systemName: "cpu")
                .font(.system(size: size * 0.78, weight: .medium))
                .foregroundStyle(palette.fgMuted)
                .frame(width: size, height: size)
        }
    }

    private var claudeMark: some View {
        Canvas { ctx, sz in
            let c = CGPoint(x: sz.width / 2, y: sz.height / 2)
            let outer = min(sz.width, sz.height) * 0.48
            let inner = outer * 0.22
            let rays = 12
            var path = Path()
            for i in 0..<rays {
                let angle = (Double(i) / Double(rays)) * .pi * 2
                let p0 = CGPoint(x: c.x + cos(angle) * inner, y: c.y + sin(angle) * inner)
                let p1 = CGPoint(x: c.x + cos(angle) * outer, y: c.y + sin(angle) * outer)
                path.move(to: p0)
                path.addLine(to: p1)
            }
            ctx.stroke(
                path,
                with: .color(palette.usageProviderColor("claude")),
                style: StrokeStyle(lineWidth: max(1.4, size * 0.11), lineCap: .round)
            )
        }
        .frame(width: size, height: size)
    }

    private var antigravityMark: some View {
        AntigravityArchShape()
            .fill(
                LinearGradient(
                    colors: [
                        Color(hex: 0x3186FF),
                        Color(hex: 0x00B95C),
                        Color(hex: 0xFBBC04),
                        Color(hex: 0xFC413D),
                        Color(hex: 0x3186FF),
                    ],
                    startPoint: .bottomLeading,
                    endPoint: .topTrailing
                )
            )
            .frame(width: size, height: size)
    }

    private var codexMark: some View {
        Canvas { ctx, sz in
            let c = CGPoint(x: sz.width / 2, y: sz.height / 2)
            let r = min(sz.width, sz.height) * 0.28
            let offset = min(sz.width, sz.height) * 0.19
            for i in 0..<6 {
                let a = (Double(i) / 6.0) * .pi * 2
                let pc = CGPoint(x: c.x + cos(a) * offset, y: c.y + sin(a) * offset)
                let circle = Path(ellipseIn: CGRect(x: pc.x - r, y: pc.y - r, width: r * 2, height: r * 2))
                ctx.stroke(circle, with: .color(palette.fg), lineWidth: max(1.2, size * 0.085))
            }
        }
        .frame(width: size, height: size)
    }

    private var opencodeMark: some View {
        Canvas { ctx, sz in
            let pad = sz.width * 0.12
            let w = sz.width - pad * 2
            let h = sz.height - pad * 2
            let outer = CGRect(x: pad, y: pad, width: w, height: h)
            let inner = CGRect(x: pad + w * 0.25, y: pad + h * 0.4, width: w * 0.5, height: h * 0.4)
            ctx.fill(Path(inner), with: .color(palette.fgFaint))
            ctx.stroke(Path(outer), with: .color(palette.fg), lineWidth: max(2.2, size * 0.18))
        }
        .frame(width: size, height: size)
    }

    private var museMark: some View {
        Canvas { ctx, sz in
            let c = CGPoint(x: sz.width / 2, y: sz.height / 2)
            let orbit = min(sz.width, sz.height) * 0.34
            let dotR = max(1.3, size * 0.105)
            for i in 0..<8 {
                let a = (Double(i) / 8.0) * .pi * 2
                let pt = CGPoint(x: c.x + cos(a) * orbit, y: c.y + sin(a) * orbit)
                ctx.fill(
                    Path(ellipseIn: CGRect(x: pt.x - dotR, y: pt.y - dotR, width: dotR * 2, height: dotR * 2)),
                    with: .color(Color(hex: 0x3F82F6))
                )
            }
        }
        .frame(width: size, height: size)
    }
}

private struct AntigravityArchShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 24.0
        let sy = rect.height / 24.0
        func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy)
        }
        var p = Path()
        p.move(to: pt(21.751, 22.607))
        p.addCurve(to: pt(23.259, 21.099), control1: pt(23.091, 23.612), control2: pt(25.101, 22.942))
        p.addCurve(to: pt(12.037, 1.0), control1: pt(17.73, 15.74), control2: pt(18.904, 1.0))
        p.addCurve(to: pt(0.815, 21.1), control1: pt(5.17, 1.0), control2: pt(6.342, 15.74))
        p.addCurve(to: pt(2.322, 22.606), control1: pt(-1.195, 23.109), control2: pt(0.982, 23.611))
        p.addCurve(to: pt(12.037, 12.892), control1: pt(7.514, 19.089), control2: pt(7.179, 12.892))
        p.addCurve(to: pt(21.751, 22.607), control1: pt(16.894, 12.892), control2: pt(16.559, 19.089))
        p.closeSubpath()
        return p
    }
}
