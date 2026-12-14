import ScuttleCore
import SwiftUI

struct ScuttlePalette: Sendable, Equatable {
    let isDark: Bool
    let chrome: Color
    let sidebar: Color
    let canvas: Color
    let panel: Color
    let grouped: Color
    let raised: Color
    let bubble: Color
    let recessed: Color
    let hairline: Color
    let edge: Color
    let edgeStrong: Color
    let sheen: Color
    let fg: Color
    let fgMuted: Color
    let fgSubtle: Color
    let accentText: Color
    let edgeInk: Color
    var chipFill: Color { edgeInk.opacity(isDark ? 0.07 : 0.06) }
    let fgFaint: Color
    let accent: Color
    let primaryTop: Color
    let success: Color
    let warning: Color
    let danger: Color
    let primaryFill: Color
    let onPrimary: Color
    let codePill: Color
    let glass: GlassTokens

    func usageProviderColor(_ kind: String) -> Color {
        switch kind.lowercased() {
        case "claude": Color(hex: isDark ? 0xD97757 : 0xC4623F)
        case "antigravity": Color(hex: isDark ? 0x8F7EF4 : 0x7A5CE0)
        case "codex": Color(hex: isDark ? 0xD8D8DC : 0x5B5B66)
        case "opencode": Color(hex: isDark ? 0x5CB8FF : 0x1D7FC4)
        case "copilot": Color(hex: isDark ? 0x4FC27A : 0x1F8A4C)
        case "muse": Color(hex: isDark ? 0xE86AD6 : 0xB23AA3)
        default: Color(hex: isDark ? 0xC9A26B : 0x9A6B2E)
        }
    }

    var tokenInputColor: Color { Color(hex: 0x8A8A93) }
    var tokenCacheReadColor: Color { Color(hex: isDark ? 0x5E5E66 : 0x4F4F57) }
    var tokenCacheWriteColor: Color { Color(hex: isDark ? 0xB6B6BE : 0x6F86A8) }
    var tokenOutputColor: Color { Color(hex: isDark ? 0xEBEBEC : 0x26262C) }

    static func forTheme(_ theme: ScuttleThemeID) -> ScuttlePalette {
        switch theme {
        case .obsidian: obsidian
        case .obsidianPaper: obsidianPaper
        case .midnight: midnight
        case .nord: nord
        case .espresso: espresso
        case .charcoal: charcoal
        case .githubDark: githubDark
        case .oneDark: oneDark
        case .daylight: daylight
        case .paper: paper
        }
    }

    static let obsidian = ScuttlePalette(
        dark: Surfaces(chrome: 0x0F0F0F, sidebar: 0x121212, canvas: 0x181818, panel: 0x202020, grouped: 0x1E1E1E, raised: 0x262626, bubble: 0x242424),
        ink: Ink(fg: 0xEBEBEB, muted: 0xA3A3A3, subtle: 0x8A8A8A, faint: 0x737373),
        accent: 0x3F6EF0, primaryTop: 0x4B7AF5, accentText: 0x7D9BFF,
        signals: .carbon, edgeInk: .white, veil: 0x1B1B1B
    )

    static let obsidianPaper = ScuttlePalette(
        dark: Surfaces(chrome: 0x0E0E0D, sidebar: 0x10100F, canvas: 0x161615, panel: 0x1E1E1C, grouped: 0x1C1C1A, raised: 0x242422, bubble: 0x232321),
        ink: Ink(fg: 0xEDECE8, muted: 0xA2A19B, subtle: 0x8B8A84, faint: 0x75746F),
        accent: 0x3F6EF0, primaryTop: 0x4B7AF5, accentText: 0x7D9BFF,
        signals: .carbon, edgeInk: Color(hex: 0xFAF9F5), veil: 0x1A1A18
    )

    static let midnight = ScuttlePalette(
        dark: Surfaces(chrome: 0x090C14, sidebar: 0x0C111B, canvas: 0x101622, panel: 0x151D2C, grouped: 0x141B29, raised: 0x1A2436, bubble: 0x1A2436),
        ink: Ink(fg: 0xE8EDF5, muted: 0x9EACC4, subtle: 0x8B98AE, faint: 0x6F7D95),
        accent: 0x4C8BF5, primaryTop: 0x5A95F7, accentText: 0x8AB4FF,
        signals: .carbon, edgeInk: Color(hex: 0xC5D3EE), veil: 0x121A28
    )

    static let nord = ScuttlePalette(
        dark: Surfaces(chrome: 0x22262F, sidebar: 0x272C36, canvas: 0x2E3440, panel: 0x353C4A, grouped: 0x333A47, raised: 0x3B4252, bubble: 0x3B4252),
        ink: Ink(fg: 0xECEFF4, muted: 0xBCC7D8, subtle: 0xA3AEC0, faint: 0x8A96AB),
        accent: 0x88C0D0, primaryTop: 0x96CAD8, accentText: 0x88C0D0, onPrimary: 0x1A2029,
        signals: Signals(success: 0xA3BE8C, warning: 0xEBCB8B, danger: 0xBF616A),
        edgeInk: Color(hex: 0xD8DEE9), veil: 0x2B313C
    )

    static let espresso = ScuttlePalette(
        dark: Surfaces(chrome: 0x100D0B, sidebar: 0x14110F, canvas: 0x181512, panel: 0x1F1B17, grouped: 0x1D1915, raised: 0x26211C, bubble: 0x25201B),
        ink: Ink(fg: 0xEEE9E2, muted: 0xB1A89C, subtle: 0x958C80, faint: 0x857D73),
        accent: 0xD97757, primaryTop: 0xE08364, accentText: 0xF0A489,
        signals: Signals(success: 0x6BBF85, warning: 0xE8B45A, danger: 0xEA6C63),
        edgeInk: Color(hex: 0xF5EBDD), veil: 0x1C1814
    )

    static let charcoal = ScuttlePalette(
        dark: Surfaces(chrome: 0x1C1C1C, sidebar: 0x1C1C1C, canvas: 0x161616, panel: 0x1E1E1E, grouped: 0x1E1E1E, raised: 0x262626, bubble: 0x232323),
        ink: Ink(fg: 0xE3E3E1, muted: 0xA0A09E, subtle: 0x8F8F8D, faint: 0x7A7A78),
        accent: 0x2383E2, primaryTop: 0x2E8CE8, accentText: 0x4A9EEA,
        signals: .carbon, edgeInk: .white, veil: 0x1E1E1E
    )

    static let githubDark = ScuttlePalette(
        dark: Surfaces(chrome: 0x010409, sidebar: 0x010409, canvas: 0x0D1117, panel: 0x151B23, grouped: 0x151B23, raised: 0x212830, bubble: 0x212830),
        ink: Ink(fg: 0xF0F6FC, muted: 0x9198A1, subtle: 0x8B929B, faint: 0x6E7681),
        accent: 0x1F6FEB, primaryTop: 0x2A78F0, accentText: 0x4493F8,
        signals: Signals(success: 0x3FB950, warning: 0xD29922, danger: 0xF85149),
        edgeInk: Color(hex: 0xD1D7E0), veil: 0x151B23
    )

    static let oneDark = ScuttlePalette(
        dark: Surfaces(chrome: 0x1E2227, sidebar: 0x21252B, canvas: 0x282C34, panel: 0x2C313A, grouped: 0x2C313A, raised: 0x2F343D, bubble: 0x2F343D),
        ink: Ink(fg: 0xDCDFE4, muted: 0xABB2BF, subtle: 0x9DA5B3, faint: 0x7F848E),
        accent: 0x4D78CC, primaryTop: 0x5782D6, accentText: 0x61AFEF,
        signals: Signals(success: 0x98C379, warning: 0xE5C07B, danger: 0xE06C75),
        edgeInk: Color(hex: 0xDCDFE4), veil: 0x282C34
    )

    static let daylight = ScuttlePalette(
        light: Surfaces(chrome: 0xE9E9ED, sidebar: 0xEFEFF3, canvas: 0xFFFFFF, panel: 0xF7F7F9, grouped: 0xFFFFFF, raised: 0xFFFFFF, bubble: 0xF2F2F5),
        ink: Ink(fg: 0x141416, muted: 0x525159, subtle: 0x67666F, faint: 0x8A8992),
        accent: 0x2563EB, primaryTop: 0x326EF0, accentText: 0x1D4ED8,
        signals: Signals(success: 0x166534, warning: 0x854D0E, danger: 0xB91C1C),
        edgeInk: Color(hex: 0x0F172A)
    )

    static let paper = ScuttlePalette(
        light: Surfaces(chrome: 0xEBE6DD, sidebar: 0xEEEAE1, canvas: 0xF8F5EF, panel: 0xFDFBF7, grouped: 0xFFFDF9, raised: 0xFFFFFF, bubble: 0xEFE9DF),
        ink: Ink(fg: 0x1F1B16, muted: 0x595046, subtle: 0x6E655A, faint: 0x8C8276),
        accent: 0xC25934, primaryTop: 0xCC6541, accentText: 0xA3441F,
        signals: Signals(success: 0x276749, warning: 0x8A5A14, danger: 0xA82626),
        edgeInk: Color(hex: 0x2A2116)
    )
}

struct GlassTokens: Sendable, Equatable {
    let veil: Color
    let solidVeil: Color
    let rimTop: Color
    let rimBottom: Color
    let shadow: Color
}

private struct Surfaces {
    let chrome: UInt32
    let sidebar: UInt32
    let canvas: UInt32
    let panel: UInt32
    let grouped: UInt32
    let raised: UInt32
    let bubble: UInt32
}

private struct Ink {
    let fg: UInt32
    let muted: UInt32
    let subtle: UInt32
    let faint: UInt32
}

private struct Signals {
    let success: UInt32
    let warning: UInt32
    let danger: UInt32

    static let carbon = Signals(success: 0x55AE65, warning: 0xE3B04B, danger: 0xEE6457)
}

private extension ScuttlePalette {
    init(
        dark surfaces: Surfaces,
        ink: Ink,
        accent: UInt32,
        primaryTop: UInt32,
        accentText: UInt32,
        onPrimary: UInt32 = 0xFFFFFF,
        signals: Signals,
        edgeInk: Color,
        veil: UInt32
    ) {
        self.init(
            isDark: true,
            chrome: Color(hex: surfaces.chrome),
            sidebar: Color(hex: surfaces.sidebar),
            canvas: Color(hex: surfaces.canvas),
            panel: Color(hex: surfaces.panel),
            grouped: Color(hex: surfaces.grouped),
            raised: Color(hex: surfaces.raised),
            bubble: Color(hex: surfaces.bubble),
            recessed: Color(hex: surfaces.sidebar),
            hairline: edgeInk.opacity(0.075),
            edge: edgeInk.opacity(0.085),
            edgeStrong: edgeInk.opacity(0.14),
            sheen: edgeInk.opacity(0.045),
            fg: Color(hex: ink.fg),
            fgMuted: Color(hex: ink.muted),
            fgSubtle: Color(hex: ink.subtle),
            accentText: Color(hex: accentText),
            edgeInk: edgeInk,
            fgFaint: Color(hex: ink.faint),
            accent: Color(hex: accent),
            primaryTop: Color(hex: primaryTop),
            success: Color(hex: signals.success),
            warning: Color(hex: signals.warning),
            danger: Color(hex: signals.danger),
            primaryFill: Color(hex: accent),
            onPrimary: Color(hex: onPrimary),
            codePill: edgeInk.opacity(0.08),
            glass: GlassTokens(
                veil: Color(hex: veil).opacity(0.72),
                solidVeil: Color(hex: surfaces.panel).opacity(0.96),
                rimTop: Color.white.opacity(0.14),
                rimBottom: Color.white.opacity(0.04),
                shadow: Color.black.opacity(0.32)
            )
        )
    }

    init(
        light surfaces: Surfaces,
        ink: Ink,
        accent: UInt32,
        primaryTop: UInt32,
        accentText: UInt32,
        signals: Signals,
        edgeInk: Color
    ) {
        self.init(
            isDark: false,
            chrome: Color(hex: surfaces.chrome),
            sidebar: Color(hex: surfaces.sidebar),
            canvas: Color(hex: surfaces.canvas),
            panel: Color(hex: surfaces.panel),
            grouped: Color(hex: surfaces.grouped),
            raised: Color(hex: surfaces.raised),
            bubble: Color(hex: surfaces.bubble),
            recessed: Color(hex: surfaces.sidebar),
            hairline: edgeInk.opacity(0.08),
            edge: edgeInk.opacity(0.10),
            edgeStrong: edgeInk.opacity(0.18),
            sheen: Color.white.opacity(0.75),
            fg: Color(hex: ink.fg),
            fgMuted: Color(hex: ink.muted),
            fgSubtle: Color(hex: ink.subtle),
            accentText: Color(hex: accentText),
            edgeInk: edgeInk,
            fgFaint: Color(hex: ink.faint),
            accent: Color(hex: accent),
            primaryTop: Color(hex: primaryTop),
            success: Color(hex: signals.success),
            warning: Color(hex: signals.warning),
            danger: Color(hex: signals.danger),
            primaryFill: Color(hex: accent),
            onPrimary: Color.white,
            codePill: edgeInk.opacity(0.06),
            glass: GlassTokens(
                veil: Color.white.opacity(0.84),
                solidVeil: Color.white.opacity(0.96),
                rimTop: Color.white.opacity(0.9),
                rimBottom: edgeInk.opacity(0.08),
                shadow: edgeInk.opacity(0.08)
            )
        )
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }
}

extension ScuttleThemeID {
    var displayName: String {
        switch self {
        case .obsidian: "Obsidian"
        case .obsidianPaper: "Obsidian Paper"
        case .midnight: "Midnight"
        case .nord: "Nord"
        case .espresso: "Espresso"
        case .charcoal: "Charcoal"
        case .githubDark: "GitHub Dark"
        case .oneDark: "One Dark"
        case .daylight: "Daylight"
        case .paper: "Paper"
        }
    }
}
