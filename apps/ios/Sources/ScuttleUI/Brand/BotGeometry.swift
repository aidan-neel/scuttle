import SwiftUI

/// A native port of `apps/web/src/components/ui/botIdenticonShapes.ts`. Every body is laid
/// out in a 100×100 unit box with roughly equal visual weight, then scaled by its view.
enum BotShapeKind: String, CaseIterable, Sendable {
    case orb, cloud, pebble, sparkle, clover, heart, puff, drop, bean, delta, house, burst, hex

    init(avatarShape: String) {
        switch avatarShape.lowercased() {
        case "squircle", "square": self = .pebble
        case "pill", "capsule": self = .bean
        case "blob", "circle": self = .orb
        case "star": self = .sparkle
        default:
            self = BotShapeKind(rawValue: avatarShape.lowercased()) ?? Self.stable(for: avatarShape)
        }
    }

    var eyes: CGPoint {
        switch self {
        case .orb: CGPoint(x: 56, y: 44)
        case .cloud: CGPoint(x: 52, y: 46)
        case .pebble: CGPoint(x: 55, y: 46)
        case .sparkle: CGPoint(x: 52, y: 48)
        case .clover: CGPoint(x: 54, y: 47)
        case .heart: CGPoint(x: 54, y: 50)
        case .puff: CGPoint(x: 54, y: 46)
        case .drop: CGPoint(x: 55, y: 57)
        case .bean: CGPoint(x: 57, y: 46)
        case .delta: CGPoint(x: 47, y: 48)
        case .house: CGPoint(x: 53, y: 52)
        case .burst: CGPoint(x: 53, y: 48)
        case .hex: CGPoint(x: 54, y: 47)
        }
    }

    private static func stable(for seed: String) -> BotShapeKind {
        let sum = seed.unicodeScalars.reduce(0) { $0 &+ Int($1.value) }
        return allCases[sum % allCases.count]
    }
}

enum BotGeometry {
    private static let center: CGFloat = 50
    private static let targetArea: CGFloat = 4800
    private static let maxExtent: CGFloat = 94
    private static let flattenSteps = 12
    private static let cornerRoundness: CGFloat = 0.42

    static func bodyPath(_ kind: BotShapeKind) -> Path {
        switch kind {
        case .orb: settle(lobes: [Lobe(x: 0, y: 0, radius: 1)], tilt: 0)
        case .cloud: settle(lobes: cloudLobes, tilt: -6)
        case .pebble: settle(curve: spline(plump(box(1, 1), reach: 0.4, bow: 0.04)), tilt: -13)
        case .sparkle: settle(curve: spline(star(tips: 4, valley: 0.47, spread: 0.035)), tilt: 12)
        case .clover: settle(lobes: bloom(count: 4, radius: 1.02), tilt: 20)
        case .heart: settle(curve: spline(heartControls), tilt: -12)
        case .puff: settle(lobes: bloom(count: 8, radius: 0.55) + [Lobe(x: 0, y: 0, radius: 0.8)], tilt: 9)
        case .drop: settle(curve: spline(dropControls), tilt: -16)
        case .bean: settle(curve: spline(capsule(stretch: 0.62)), tilt: -10)
        case .delta: settle(curve: spline(plump(deltaVertices, reach: 0.42, bow: 0.16)), tilt: 7)
        case .house: settle(curve: spline(plump(houseVertices, reach: 0.3, bow: 0.04)), tilt: 8)
        case .burst: settle(curve: spline(star(tips: 6, valley: 0.58, spread: 0.035)), tilt: 10)
        case .hex: settle(curve: spline(plump(ring(6), reach: 0.2, bow: 0.02)), tilt: 22)
        }
    }

    // MARK: Outline primitives

    private struct Segment {
        let leave: CGPoint
        let arrive: CGPoint
        let end: CGPoint
    }

    private struct Lobe {
        let x: CGFloat
        let y: CGFloat
        let radius: CGFloat
    }

    private static let cloudLobes = [
        Lobe(x: -27, y: 5, radius: 16), Lobe(x: -11, y: -9, radius: 22), Lobe(x: 14, y: -5, radius: 19),
        Lobe(x: 29, y: 8, radius: 15), Lobe(x: 11, y: 15, radius: 17), Lobe(x: -11, y: 15, radius: 18),
    ]

    private static let heartControls = points([
        (0, -10), (0, -10), (12, -30), (32, -32), (44, -14), (38, 6), (24, 24),
        (5, 42), (-5, 42), (-24, 24), (-38, 6), (-44, -14), (-32, -32), (-12, -30),
    ])

    private static let dropControls = points([
        (-5, -44), (5, -44), (22, -20), (36, 8), (26, 36), (0, 45), (-26, 36), (-36, 8), (-22, -20),
    ])

    private static let houseVertices = points([
        (0, -1.08), (1, -0.28), (0.84, 0.94), (-0.84, 0.94), (-1, -0.28),
    ])

    private static let deltaVertices = points([
        (-0.82, -1), (1.08, 0), (-0.82, 1),
    ])

    private static func points(_ pairs: [(CGFloat, CGFloat)]) -> [CGPoint] {
        pairs.map { CGPoint(x: $0.0, y: $0.1) }
    }

    private static func mix(_ from: CGPoint, _ to: CGPoint, _ t: CGFloat) -> CGPoint {
        CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t)
    }

    private static func wrap<Item>(_ items: [Item], _ index: Int) -> Item {
        items[((index % items.count) + items.count) % items.count]
    }

    private static func polar(_ radius: CGFloat, turn: CGFloat) -> CGPoint {
        let angle = (turn - 0.25) * 2 * .pi
        return CGPoint(x: cos(angle) * radius, y: sin(angle) * radius)
    }

    private static func ring(_ count: Int) -> [CGPoint] {
        (0..<count).map { polar(1, turn: CGFloat($0) / CGFloat(count)) }
    }

    private static func box(_ width: CGFloat, _ height: CGFloat) -> [CGPoint] {
        [CGPoint(x: -width, y: -height), CGPoint(x: width, y: -height), CGPoint(x: width, y: height), CGPoint(x: -width, y: height)]
    }

    private static func toward(_ from: CGPoint, _ to: CGPoint, _ distance: CGFloat) -> CGPoint {
        mix(from, to, distance / hypot(to.x - from.x, to.y - from.y))
    }

    private static func plump(_ vertices: [CGPoint], reach: CGFloat, bow: CGFloat) -> [CGPoint] {
        let sides = vertices.indices.map { index -> CGPoint in
            let vertex = vertices[index]
            let next = wrap(vertices, index + 1)
            let middle = mix(vertex, next, 0.5)
            let length = hypot(next.x - vertex.x, next.y - vertex.y)
            return CGPoint(
                x: middle.x + ((next.y - vertex.y) / length) * bow,
                y: middle.y - ((next.x - vertex.x) / length) * bow
            )
        }

        return vertices.indices.flatMap { index -> [CGPoint] in
            let vertex = vertices[index]
            let before = wrap(sides, index - 1)
            let after = wrap(sides, index)
            let enter = toward(vertex, before, reach)
            let exit = toward(vertex, after, reach)
            return [
                toward(vertex, before, reach * 2),
                enter,
                mix(vertex, mix(enter, exit, 0.5), cornerRoundness),
                exit,
                toward(vertex, after, reach * 2),
            ]
        }
    }

    private static func capsule(stretch: CGFloat) -> [CGPoint] {
        ring(12).map { point in
            let side = (point.x * 2).rounded(.toNearestOrAwayFromZero)
            let direction: CGFloat = side > 0 ? 1 : (side < 0 ? -1 : 0)
            return CGPoint(x: point.x + direction * stretch, y: point.y)
        }
    }

    private static func star(tips: Int, valley: CGFloat, spread: CGFloat) -> [CGPoint] {
        (0..<tips).flatMap { index -> [CGPoint] in
            let turn = CGFloat(index) / CGFloat(tips)
            return [
                polar(1, turn: turn - spread),
                polar(1, turn: turn + spread),
                polar(valley, turn: turn + 0.5 / CGFloat(tips)),
            ]
        }
    }

    private static func bloom(count: Int, radius: CGFloat) -> [Lobe] {
        ring(count).map { Lobe(x: $0.x, y: $0.y, radius: radius) }
    }

    private static func spline(_ controls: [CGPoint]) -> [Segment] {
        controls.indices.map { index in
            let control = controls[index]
            let next = wrap(controls, index + 1)
            let arrive = mix(control, next, 2.0 / 3.0)
            let knot = mix(arrive, mix(next, wrap(controls, index + 2), 1.0 / 3.0), 0.5)
            return Segment(leave: mix(control, next, 1.0 / 3.0), arrive: arrive, end: knot)
        }
    }

    // MARK: Placement

    private static func rotate(_ point: CGPoint, degrees: CGFloat) -> CGPoint {
        let radians = degrees * .pi / 180
        return CGPoint(
            x: point.x * cos(radians) - point.y * sin(radians),
            y: point.x * sin(radians) + point.y * cos(radians)
        )
    }

    private static func settle(curve: [Segment], tilt: CGFloat) -> Path {
        let turned = curve.map {
            Segment(leave: rotate($0.leave, degrees: tilt), arrive: rotate($0.arrive, degrees: tilt), end: rotate($0.end, degrees: tilt))
        }
        let polygon = flatten(turned)
        let bounds = boundingBox(polygon)
        let anchor = mix(centroid(polygon), CGPoint(x: bounds.midX, y: bounds.midY), 0.5)
        let scale = min(sqrt(targetArea / area(polygon)), maxExtent / max(bounds.width, bounds.height))
        let place = { (point: CGPoint) in
            CGPoint(x: center + (point.x - anchor.x) * scale, y: center + (point.y - anchor.y) * scale)
        }

        var path = Path()
        path.move(to: place(wrap(turned, -1).end))
        for segment in turned {
            path.addCurve(to: place(segment.end), control1: place(segment.leave), control2: place(segment.arrive))
        }
        path.closeSubpath()

        return path
    }

    /// Lobed bodies are a union of circles filled with the non-zero rule, a softer stand-in
    /// for the web's filleted scallops.
    private static func settle(lobes: [Lobe], tilt: CGFloat) -> Path {
        let turned = lobes.map { lobe in
            let point = rotate(CGPoint(x: lobe.x, y: lobe.y), degrees: tilt)
            return Lobe(x: point.x, y: point.y, radius: lobe.radius)
        }
        let bounds = turned
            .map { CGRect(x: $0.x - $0.radius, y: $0.y - $0.radius, width: $0.radius * 2, height: $0.radius * 2) }
            .reduce(CGRect.null) { $0.union($1) }
        let scale = min(sqrt(targetArea / coveredArea(turned, in: bounds)), maxExtent / max(bounds.width, bounds.height))

        var path = Path()
        for lobe in turned {
            let x = center + (lobe.x - bounds.midX) * scale
            let y = center + (lobe.y - bounds.midY) * scale
            let radius = lobe.radius * scale
            path.addEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
        }

        return path
    }

    private static func flatten(_ outline: [Segment]) -> [CGPoint] {
        outline.indices.flatMap { index -> [CGPoint] in
            let segment = outline[index]
            let start = wrap(outline, index - 1).end
            return (1...flattenSteps).map { step in
                let t = CGFloat(step) / CGFloat(flattenSteps)
                let first = mix(start, segment.leave, t)
                let second = mix(segment.leave, segment.arrive, t)
                let third = mix(segment.arrive, segment.end, t)
                return mix(mix(first, second, t), mix(second, third, t), t)
            }
        }
    }

    private static func boundingBox(_ points: [CGPoint]) -> CGRect {
        let xs = points.map(\.x)
        let ys = points.map(\.y)
        let minX = xs.min() ?? 0
        let minY = ys.min() ?? 0
        return CGRect(x: minX, y: minY, width: (xs.max() ?? 0) - minX, height: (ys.max() ?? 0) - minY)
    }

    private static func area(_ polygon: [CGPoint]) -> CGFloat {
        abs(signedArea(polygon))
    }

    private static func signedArea(_ polygon: [CGPoint]) -> CGFloat {
        polygon.indices.reduce(0) { total, index in
            let point = polygon[index]
            let next = wrap(polygon, index + 1)
            return total + (point.x * next.y - next.x * point.y) / 2
        }
    }

    private static func centroid(_ polygon: [CGPoint]) -> CGPoint {
        let sums = polygon.indices.reduce(CGPoint.zero) { total, index in
            let point = polygon[index]
            let next = wrap(polygon, index + 1)
            let cross = point.x * next.y - next.x * point.y
            return CGPoint(x: total.x + (point.x + next.x) * cross, y: total.y + (point.y + next.y) * cross)
        }
        let sixArea = 6 * signedArea(polygon)
        return CGPoint(x: sums.x / sixArea, y: sums.y / sixArea)
    }

    private static func coveredArea(_ lobes: [Lobe], in bounds: CGRect) -> CGFloat {
        let samples = 48
        let cellWidth = bounds.width / CGFloat(samples)
        let cellHeight = bounds.height / CGFloat(samples)
        var covered = 0
        for row in 0..<samples {
            for column in 0..<samples {
                let x = bounds.minX + (CGFloat(column) + 0.5) * cellWidth
                let y = bounds.minY + (CGFloat(row) + 0.5) * cellHeight
                if lobes.contains(where: { hypot(x - $0.x, y - $0.y) <= $0.radius }) {
                    covered += 1
                }
            }
        }
        return CGFloat(covered) * cellWidth * cellHeight
    }
}
