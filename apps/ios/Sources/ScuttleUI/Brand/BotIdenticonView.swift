import ScuttleCore
import SwiftUI

enum BotMood: Sendable, Equatable {
    case idle, thinking, working, waiting, error
}

struct BotSwatch: Sendable, Equatable {
    let body: Color
    let eye: Color

    init(named name: String) {
        let pair = Self.table[name.lowercased()] ?? Self.stable(for: name)
        body = Color(hex: pair.body)
        eye = Color(hex: pair.eye)
    }

    private struct HexPair: Sendable {
        let body: UInt32
        let eye: UInt32
    }

    private static let table: [String: HexPair] = [
        "mint": HexPair(body: 0x4DD4A9, eye: 0x05302A),
        "sky": HexPair(body: 0x54A8FF, eye: 0x06204A),
        "amber": HexPair(body: 0xF4C852, eye: 0x3A2C02),
        "slate": HexPair(body: 0xA0AAB8, eye: 0x17171B),
        "coral": HexPair(body: 0xF07C6E, eye: 0x3F0A06),
        "white": HexPair(body: 0xF6F5F1, eye: 0x25232B),
        "brown": HexPair(body: 0xB6783F, eye: 0x1C0D02),
        "red": HexPair(body: 0xF43F4E, eye: 0x2E030B),
        "orange": HexPair(body: 0xFB6D24, eye: 0x3B1402),
        "yellow": HexPair(body: 0xFDD22E, eye: 0x3A2C02),
        "green": HexPair(body: 0x22C36D, eye: 0x05301A),
        "teal": HexPair(body: 0x15B9A7, eye: 0x032E2A),
        "blue": HexPair(body: 0x2F8CFF, eye: 0x06204A),
        "violet": HexPair(body: 0x9B6CFF, eye: 0x1F0D4A),
        "pink": HexPair(body: 0xF8529F, eye: 0x3F0622),
        "gray": HexPair(body: 0x8E8E96, eye: 0x17171B),
    ]

    private static func stable(for seed: String) -> HexPair {
        let keys = table.keys.sorted()
        let sum = seed.unicodeScalars.reduce(0) { $0 &+ Int($1.value) }
        return table[keys[sum % keys.count]] ?? HexPair(body: 0x8E8E96, eye: 0x17171B)
    }
}

/// The colourful bot blob used for agents and workers, drawn from the same geometry as the
/// web identicon so a bot looks identical on every surface.
struct BotIdenticonView: View {
    let avatar: BotAvatar
    var size: CGFloat = 26
    var mood: BotMood = .idle

    var body: some View {
        let kind = BotShapeKind(avatarShape: avatar.shape)
        let swatch = BotSwatch(named: avatar.color)

        ZStack {
            UnitShape(path: BotGeometry.bodyPath(kind))
                .fill(swatch.body)
            UnitShape(path: BotEyes.path(at: kind.eyes, mood: mood))
                .fill(swatch.eye)
            if mood == .waiting {
                UnitShape(path: BotEyes.catchlights(at: kind.eyes))
                    .fill(Color.white)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

extension BotAvatar {
    static func worker(at index: Int) -> BotAvatar {
        let palette = [("orb", "gray"), ("sparkle", "blue"), ("drop", "yellow"), ("clover", "mint")]
        let pick = palette[index % palette.count]
        return BotAvatar(shape: pick.0, color: pick.1)
    }
}

private struct UnitShape: Shape {
    let path: Path

    func path(in rect: CGRect) -> Path {
        let scale = CGAffineTransform(scaleX: rect.width / 100, y: rect.height / 100)
        return path.applying(scale.concatenating(CGAffineTransform(translationX: rect.minX, y: rect.minY)))
    }
}

private enum BotEyes {
    private static let pillGap: CGFloat = 8
    private static let pillWidth: CGFloat = 8.6

    static func path(at anchor: CGPoint, mood: BotMood) -> Path {
        switch mood {
        case .idle:
            pills(at: anchor, height: 19, tilt: -16)
        case .thinking:
            pills(at: CGPoint(x: anchor.x - 3, y: anchor.y - 3.5), height: 12, tilt: -6)
        case .working:
            bars(at: anchor)
        case .waiting:
            rounds(at: CGPoint(x: anchor.x, y: anchor.y - 1.5))
        case .error:
            pills(at: anchor, height: 7, tilt: 0)
        }
    }

    static func catchlights(at anchor: CGPoint) -> Path {
        var path = Path()
        let radius: CGFloat = 1.9
        for center in pairCenters(at: CGPoint(x: anchor.x, y: anchor.y - 1.5), gap: 8.5, width: 12) {
            let light = CGPoint(x: center.x + 1.8, y: center.y - 3.2)
            path.addEllipse(in: CGRect(x: light.x - radius, y: light.y - radius, width: radius * 2, height: radius * 2))
        }
        return path
    }

    private static func pairCenters(at anchor: CGPoint, gap: CGFloat, width: CGFloat) -> [CGPoint] {
        let offset = (gap + width) / 2
        return [CGPoint(x: anchor.x - offset, y: anchor.y), CGPoint(x: anchor.x + offset, y: anchor.y)]
    }

    private static func pills(at anchor: CGPoint, height: CGFloat, tilt: CGFloat) -> Path {
        var path = Path()
        for center in pairCenters(at: anchor, gap: pillGap, width: pillWidth) {
            let rect = CGRect(x: -pillWidth / 2, y: -height / 2, width: pillWidth, height: height)
            let pill = Path(roundedRect: rect, cornerRadius: pillWidth / 2)
            let place = CGAffineTransform(rotationAngle: tilt * .pi / 180)
                .concatenating(CGAffineTransform(translationX: center.x, y: center.y))
            path.addPath(pill, transform: place)
        }
        return path
    }

    private static func bars(at anchor: CGPoint) -> Path {
        var path = Path()
        let size = CGSize(width: 10.4, height: 7.2)
        for center in pairCenters(at: anchor, gap: 8.6, width: size.width) {
            let rect = CGRect(x: center.x - size.width / 2, y: center.y - size.height / 2, width: size.width, height: size.height)
            path.addRoundedRect(in: rect, cornerSize: CGSize(width: 3.6, height: 3.6))
        }
        return path
    }

    private static func rounds(at anchor: CGPoint) -> Path {
        var path = Path()
        let radii = CGSize(width: 6, height: 9)
        for center in pairCenters(at: anchor, gap: 8.5, width: radii.width * 2) {
            path.addEllipse(in: CGRect(
                x: center.x - radii.width,
                y: center.y - radii.height,
                width: radii.width * 2,
                height: radii.height * 2
            ))
        }
        return path
    }
}
