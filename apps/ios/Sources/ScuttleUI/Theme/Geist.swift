import CoreText
import SwiftUI

extension Font {
    private static let registeredGeist: Void = {
        for url in Bundle.module.urls(forResourcesWithExtension: "ttf", subdirectory: nil) ?? [] {
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }()

    static func geist(size: CGFloat, weight: Weight = .regular, mono: Bool = false) -> Font {
        custom(geistName(weight, mono: mono), size: size, relativeTo: textStyle(for: size))
    }

    static func geist(_ style: TextStyle, weight: Weight = .regular, mono: Bool = false) -> Font {
        let size: CGFloat = switch style {
        case .caption2: 12.5
        case .caption: 13.5
        case .footnote: 14.5
        case .subheadline: 16
        default: 18
        }
        return custom(geistName(weight, mono: mono), size: size, relativeTo: style)
    }

    private static func textStyle(for size: CGFloat) -> TextStyle {
        switch size {
        case 24...: .title2
        case 20...: .title3
        case 17...: .body
        case 15...: .subheadline
        case 13...: .footnote
        default: .caption
        }
    }

    private static func geistName(_ weight: Weight, mono: Bool) -> String {
        _ = registeredGeist
        let suffix = switch weight {
        case .bold: mono ? "SemiBold" : "Bold"
        case .semibold: "SemiBold"
        case .medium: "Medium"
        default: "Regular"
        }
        return (mono ? "GeistMono-" : "Geist-") + suffix
    }
}
