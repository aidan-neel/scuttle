import SwiftUI

/// The Scuttle mark from `design/logo/mark.svg`: a tilted squircle with two cut-out eyes.
/// Fill it with `FillStyle(eoFill: true)` so the eyes read as holes.
struct ScuttleMarkShape: Shape {
    private static let cropOrigin: CGFloat = 14
    private static let cropSide: CGFloat = 92

    func path(in rect: CGRect) -> Path {
        let side = min(rect.width, rect.height)
        let scale = side / Self.cropSide
        let placement = CGAffineTransform(translationX: -Self.cropOrigin, y: -Self.cropOrigin)
            .concatenating(CGAffineTransform(scaleX: scale, y: scale))
            .concatenating(CGAffineTransform(translationX: rect.midX - side / 2, y: rect.midY - side / 2))

        var mark = Self.bodyPath()
        mark.addPath(Self.eyePath(rect: CGRect(x: -4.905, y: -3.705, width: 10.821, height: 22.845), shift: CGPoint(x: -0.15, y: 1.74)))
        mark.addPath(Self.eyePath(rect: CGRect(x: 19.035, y: -4.401, width: 10.821, height: 22.845), shift: CGPoint(x: 0.15, y: -1.74)))

        return mark.applying(placement)
    }

    private static func bodyPath() -> Path {
        var body = Path()
        let p0 = CGPoint(x: 27.096, y: 33.24)
        let p1 = CGPoint(x: 51.828, y: 18.384)
        let p2 = CGPoint(x: 86.76, y: 27.096)
        let p3 = CGPoint(x: 101.616, y: 51.828)
        let p4 = CGPoint(x: 92.904, y: 86.76)
        let p5 = CGPoint(x: 68.172, y: 101.616)
        let p6 = CGPoint(x: 33.24, y: 92.904)
        let p7 = CGPoint(x: 18.384, y: 68.172)

        body.move(to: p0)
        addSplitQuad(to: &body, from: p0, control: CGPoint(x: 32.028, y: 13.452), to: p1)
        body.addLine(to: p2)
        addSplitQuad(to: &body, from: p2, control: CGPoint(x: 106.548, y: 32.028), to: p3)
        body.addLine(to: p4)
        addSplitQuad(to: &body, from: p4, control: CGPoint(x: 87.972, y: 106.548), to: p5)
        body.addLine(to: p6)
        addSplitQuad(to: &body, from: p6, control: CGPoint(x: 13.452, y: 87.972), to: p7)
        body.closeSubpath()

        return body
    }

    // Splitting at t = 0.8005 places each curve's axis extremum on an endpoint so SwiftUI's
    // endpoint-based bounding box never clips the rounded corners in ImageRenderer.
    private static func addSplitQuad(
        to path: inout Path,
        from p0: CGPoint,
        control c: CGPoint,
        to p2: CGPoint,
        t: CGFloat = 0.8005
    ) {
        let q0 = CGPoint(x: p0.x + (c.x - p0.x) * t, y: p0.y + (c.y - p0.y) * t)
        let q1 = CGPoint(x: c.x + (p2.x - c.x) * t, y: c.y + (p2.y - c.y) * t)
        let mid = CGPoint(x: q0.x + (q1.x - q0.x) * t, y: q0.y + (q1.y - q0.y) * t)
        path.addQuadCurve(to: mid, control: q0)
        path.addQuadCurve(to: p2, control: q1)
    }

    private static func eyePath(rect: CGRect, shift: CGPoint) -> Path {
        let eyeGroupOrigin = CGPoint(x: 55, y: 47)
        let tilt = CGAffineTransform(rotationAngle: 10 * .pi / 180)
            .concatenating(CGAffineTransform(translationX: eyeGroupOrigin.x + shift.x, y: eyeGroupOrigin.y + shift.y))

        return Path(roundedRect: rect, cornerRadius: 4.5).applying(tilt)
    }
}

public struct ScuttleMarkView: View {
    public var size: CGFloat
    public var color: Color?

    @Environment(\.palette) private var palette

    public init(size: CGFloat = 22, color: Color? = nil) {
        self.size = size
        self.color = color
    }

    public var body: some View {
        let fillColor = color ?? palette.fg
        Canvas { context, canvasSize in
            let rect = CGRect(origin: .zero, size: canvasSize)
            let path = ScuttleMarkShape().path(in: rect)
            context.fill(path, with: .color(fillColor), style: FillStyle(eoFill: true))
        }
        .frame(width: size, height: size)
        .accessibilityLabel("Scuttle")
    }
}

struct ScuttleWordmark: View {
    var size: CGFloat = 22

    @Environment(\.palette) private var palette

    var body: some View {
        Text("scuttle")
            .font(.system(size: size, weight: .semibold))
            .tracking(-0.02 * size)
            .foregroundStyle(palette.fg)
    }
}

/// Crisp vector GitHub mark for the secondary sign-in button.
struct GitHubMarkView: View {
    var size: CGFloat = 16

    var body: some View {
        GitHubMarkShape()
            .fill(style: FillStyle(eoFill: true))
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

private struct GitHubMarkShape: Shape {
    func path(in rect: CGRect) -> Path {
        let sx = rect.width / 24
        let sy = rect.height / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy)
        }
        var path = Path()
        path.move(to: p(12, 1.5))
        path.addCurve(to: p(1.5, 12), control1: p(6.2, 1.5), control2: p(1.5, 6.2))
        path.addCurve(to: p(8.68, 21.96), control1: p(1.5, 16.64), control2: p(4.51, 20.57))
        path.addCurve(to: p(9.37, 21.46), control1: p(9.2, 22.06), control2: p(9.37, 21.74))
        path.addLine(to: p(9.37, 19.65))
        path.addCurve(to: p(6.05, 18.25), control1: p(6.45, 20.28), control2: p(5.84, 18.25))
        path.addCurve(to: p(4.88, 16.8), control1: p(5.57, 17.04), control2: p(4.88, 16.8))
        path.addCurve(to: p(4.96, 16.57), control1: p(4.1, 16.27), control2: p(4.96, 16.57))
        path.addCurve(to: p(6.58, 17.65), control1: p(6.0, 16.64), control2: p(6.58, 17.65))
        path.addCurve(to: p(9.45, 18.3), control1: p(7.52, 19.26), control2: p(9.05, 18.8))
        path.addCurve(to: p(10.17, 16.92), control1: p(9.55, 17.62), control2: p(9.82, 17.16))
        path.addCurve(to: p(5.4, 11.75), control1: p(7.84, 16.66), control2: p(5.4, 15.76))
        path.addCurve(to: p(6.49, 8.85), control1: p(5.4, 10.6), control2: p(5.81, 9.65))
        path.addCurve(to: p(6.59, 6.0), control1: p(6.38, 8.58), control2: p(6.02, 7.5))
        path.addCurve(to: p(9.48, 7.1), control1: p(6.59, 6.0), control2: p(7.48, 5.72))
        path.addCurve(to: p(14.52, 7.1), control1: p(11.15, 6.64), control2: p(12.85, 6.64))
        path.addCurve(to: p(17.41, 6.0), control1: p(16.52, 5.72), control2: p(17.41, 6.0))
        path.addCurve(to: p(17.51, 8.85), control1: p(17.98, 7.5), control2: p(17.62, 8.58))
        path.addCurve(to: p(18.6, 11.75), control1: p(18.19, 9.65), control2: p(18.6, 10.6))
        path.addCurve(to: p(13.82, 16.91), control1: p(18.6, 15.77), control2: p(16.15, 16.65))
        path.addCurve(to: p(14.63, 19.22), control1: p(14.27, 17.3), control2: p(14.63, 18.08))
        path.addLine(to: p(14.63, 21.46))
        path.addCurve(to: p(15.33, 21.96), control1: p(14.63, 21.74), control2: p(14.81, 22.07))
        path.addCurve(to: p(22.5, 12), control1: p(19.5, 20.57), control2: p(22.5, 16.64))
        path.addCurve(to: p(12, 1.5), control1: p(22.5, 6.2), control2: p(17.8, 1.5))
        path.closeSubpath()
        return path
    }
}
