import SwiftUI

struct SVGPathShape: Shape {
    let data: String
    var viewBox: CGRect = CGRect(x: 0, y: 0, width: 24, height: 24)

    func path(in rect: CGRect) -> Path {
        let raw = SVGPathParser.parse(data)
        guard viewBox.width > 0, viewBox.height > 0 else { return raw }
        let sx = rect.width / viewBox.width
        let sy = rect.height / viewBox.height
        let scale = min(sx, sy)
        let dx = rect.minX + (rect.width - viewBox.width * scale) / 2 - viewBox.minX * scale
        let dy = rect.minY + (rect.height - viewBox.height * scale) / 2 - viewBox.minY * scale
        let transform = CGAffineTransform(translationX: dx, y: dy).scaledBy(x: scale, y: scale)
        return raw.applying(transform)
    }
}

enum SVGPathParser {
    static func parse(_ d: String) -> Path {
        let chars = Array(d.unicodeScalars)
        let count = chars.count
        var i = 0
        var path = Path()
        var current = CGPoint.zero
        var subpathStart = CGPoint.zero
        var lastCubicControl: CGPoint?
        var lastQuadControl: CGPoint?
        var cmd: Character = "M"

        func skipSeparators() {
            while i < count {
                let v = chars[i].value
                if v == 0x20 || v == 0x09 || v == 0x0A || v == 0x0D || v == 0x2C {
                    i += 1
                } else {
                    break
                }
            }
        }

        func isCommand(_ s: UnicodeScalar) -> Bool {
            switch s {
            case "M", "m", "L", "l", "H", "h", "V", "v", "C", "c", "S", "s", "Q", "q", "T", "t", "A", "a", "Z", "z":
                return true
            default:
                return false
            }
        }

        func readNumber() -> CGFloat? {
            skipSeparators()
            guard i < count else { return nil }
            let start = i
            if chars[i] == "+" || chars[i] == "-" { i += 1 }
            var sawDigit = false
            while i < count, chars[i] >= "0" && chars[i] <= "9" {
                sawDigit = true
                i += 1
            }
            if i < count, chars[i] == "." {
                i += 1
                while i < count, chars[i] >= "0" && chars[i] <= "9" {
                    sawDigit = true
                    i += 1
                }
            }
            guard sawDigit else {
                i = start
                return nil
            }
            if i < count, chars[i] == "e" || chars[i] == "E" {
                let expStart = i
                i += 1
                if i < count, chars[i] == "+" || chars[i] == "-" { i += 1 }
                var expDigits = false
                while i < count, chars[i] >= "0" && chars[i] <= "9" {
                    expDigits = true
                    i += 1
                }
                if !expDigits { i = expStart }
            }
            let str = String(String.UnicodeScalarView(chars[start..<i]))
            return Double(str).map { CGFloat($0) }
        }

        func readFlag() -> Bool? {
            skipSeparators()
            guard i < count else { return nil }
            if chars[i] == "0" { i += 1; return false }
            if chars[i] == "1" { i += 1; return true }
            return nil
        }

        while true {
            skipSeparators()
            guard i < count else { break }
            let loopStart = i
            if isCommand(chars[i]) {
                cmd = Character(chars[i])
                i += 1
            }
            switch cmd {
            case "M", "m":
                guard let x = readNumber(), let y = readNumber() else { break }
                let pt = cmd == "m" ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                path.move(to: pt)
                current = pt
                subpathStart = pt
                lastCubicControl = nil
                lastQuadControl = nil
                cmd = cmd == "m" ? "l" : "L"
            case "L", "l":
                guard let x = readNumber(), let y = readNumber() else { break }
                let pt = cmd == "l" ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                path.addLine(to: pt)
                current = pt
                lastCubicControl = nil
                lastQuadControl = nil
            case "H", "h":
                guard let x = readNumber() else { break }
                let pt = CGPoint(x: cmd == "h" ? current.x + x : x, y: current.y)
                path.addLine(to: pt)
                current = pt
                lastCubicControl = nil
                lastQuadControl = nil
            case "V", "v":
                guard let y = readNumber() else { break }
                let pt = CGPoint(x: current.x, y: cmd == "v" ? current.y + y : y)
                path.addLine(to: pt)
                current = pt
                lastCubicControl = nil
                lastQuadControl = nil
            case "C", "c":
                guard let x1 = readNumber(), let y1 = readNumber(),
                    let x2 = readNumber(), let y2 = readNumber(),
                    let x = readNumber(), let y = readNumber()
                else { break }
                let rel = cmd == "c"
                let c1 = CGPoint(x: rel ? current.x + x1 : x1, y: rel ? current.y + y1 : y1)
                let c2 = CGPoint(x: rel ? current.x + x2 : x2, y: rel ? current.y + y2 : y2)
                let end = CGPoint(x: rel ? current.x + x : x, y: rel ? current.y + y : y)
                path.addCurve(to: end, control1: c1, control2: c2)
                current = end
                lastCubicControl = c2
                lastQuadControl = nil
            case "S", "s":
                guard let x2 = readNumber(), let y2 = readNumber(),
                    let x = readNumber(), let y = readNumber()
                else { break }
                let rel = cmd == "s"
                let c1 = lastCubicControl.map { CGPoint(x: 2 * current.x - $0.x, y: 2 * current.y - $0.y) } ?? current
                let c2 = CGPoint(x: rel ? current.x + x2 : x2, y: rel ? current.y + y2 : y2)
                let end = CGPoint(x: rel ? current.x + x : x, y: rel ? current.y + y : y)
                path.addCurve(to: end, control1: c1, control2: c2)
                current = end
                lastCubicControl = c2
                lastQuadControl = nil
            case "Q", "q":
                guard let x1 = readNumber(), let y1 = readNumber(),
                    let x = readNumber(), let y = readNumber()
                else { break }
                let rel = cmd == "q"
                let c1 = CGPoint(x: rel ? current.x + x1 : x1, y: rel ? current.y + y1 : y1)
                let end = CGPoint(x: rel ? current.x + x : x, y: rel ? current.y + y : y)
                path.addQuadCurve(to: end, control: c1)
                current = end
                lastQuadControl = c1
                lastCubicControl = nil
            case "T", "t":
                guard let x = readNumber(), let y = readNumber() else { break }
                let rel = cmd == "t"
                let c1 = lastQuadControl.map { CGPoint(x: 2 * current.x - $0.x, y: 2 * current.y - $0.y) } ?? current
                let end = CGPoint(x: rel ? current.x + x : x, y: rel ? current.y + y : y)
                path.addQuadCurve(to: end, control: c1)
                current = end
                lastQuadControl = c1
                lastCubicControl = nil
            case "A", "a":
                guard let rx = readNumber(), let ry = readNumber(),
                    let rot = readNumber(),
                    let largeArc = readFlag(), let sweep = readFlag(),
                    let x = readNumber(), let y = readNumber()
                else { break }
                let end = cmd == "a" ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
                addArc(to: &path, from: current, to: end, rx: rx, ry: ry, xAxisRotation: rot, largeArc: largeArc, sweep: sweep)
                current = end
                lastCubicControl = nil
                lastQuadControl = nil
            case "Z", "z":
                path.closeSubpath()
                current = subpathStart
                lastCubicControl = nil
                lastQuadControl = nil
            default:
                i += 1
            }
            if i == loopStart { i += 1 }
        }
        return path
    }

    private static func addArc(
        to path: inout Path,
        from p1: CGPoint,
        to p2: CGPoint,
        rx rawRx: CGFloat,
        ry rawRy: CGFloat,
        xAxisRotation: CGFloat,
        largeArc: Bool,
        sweep: Bool
    ) {
        if p1 == p2 { return }
        var rx = abs(rawRx)
        var ry = abs(rawRy)
        if rx < 1e-6 || ry < 1e-6 {
            path.addLine(to: p2)
            return
        }
        let phi = xAxisRotation * .pi / 180
        let cosPhi = cos(phi)
        let sinPhi = sin(phi)
        let dx2 = (p1.x - p2.x) / 2
        let dy2 = (p1.y - p2.y) / 2
        let x1p = cosPhi * dx2 + sinPhi * dy2
        let y1p = -sinPhi * dx2 + cosPhi * dy2

        let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
        if lambda > 1 {
            let root = sqrt(lambda)
            rx *= root
            ry *= root
        }

        let rxSq = rx * rx
        let rySq = ry * ry
        let x1pSq = x1p * x1p
        let y1pSq = y1p * y1p
        let num = max(0, rxSq * rySq - rxSq * y1pSq - rySq * x1pSq)
        let den = rxSq * y1pSq + rySq * x1pSq
        let coef = (largeArc == sweep ? -1.0 : 1.0) * sqrt(den > 0 ? num / den : 0)
        let cxp = coef * (rx * y1p / ry)
        let cyp = coef * -(ry * x1p / rx)

        let cx = cosPhi * cxp - sinPhi * cyp + (p1.x + p2.x) / 2
        let cy = sinPhi * cxp + cosPhi * cyp + (p1.y + p2.y) / 2

        func angle(_ u: CGPoint, _ v: CGPoint) -> CGFloat {
            let dot = u.x * v.x + u.y * v.y
            let len = sqrt((u.x * u.x + u.y * u.y) * (v.x * v.x + v.y * v.y))
            let clamped = max(-1, min(1, len > 0 ? dot / len : 1))
            let sign: CGFloat = (u.x * v.y - u.y * v.x) < 0 ? -1 : 1
            return sign * acos(clamped)
        }

        let v1 = CGPoint(x: (x1p - cxp) / rx, y: (y1p - cyp) / ry)
        let v2 = CGPoint(x: (-x1p - cxp) / rx, y: (-y1p - cyp) / ry)
        let theta1 = angle(CGPoint(x: 1, y: 0), v1)
        var dTheta = angle(v1, v2)
        if !sweep && dTheta > 0 { dTheta -= 2 * .pi }
        if sweep && dTheta < 0 { dTheta += 2 * .pi }

        let segments = max(1, Int(ceil(abs(dTheta) / (.pi / 2))))
        let delta = dTheta / CGFloat(segments)
        let alpha = (4.0 / 3.0) * tan(delta / 4.0)

        func mapPoint(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: cosPhi * rx * x - sinPhi * ry * y + cx, y: sinPhi * rx * x + cosPhi * ry * y + cy)
        }

        var t1 = theta1
        for _ in 0..<segments {
            let t2 = t1 + delta
            let c1x = cos(t1) - alpha * sin(t1)
            let c1y = sin(t1) + alpha * cos(t1)
            let c2x = cos(t2) + alpha * sin(t2)
            let c2y = sin(t2) - alpha * cos(t2)
            path.addCurve(
                to: mapPoint(cos(t2), sin(t2)),
                control1: mapPoint(c1x, c1y),
                control2: mapPoint(c2x, c2y)
            )
            t1 = t2
        }
    }
}
