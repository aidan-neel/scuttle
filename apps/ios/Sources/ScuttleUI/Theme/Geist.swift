import CoreText
import SwiftUI

extension Font {
    private static let registeredGeist: Void = {
        for url in Bundle.module.urls(forResourcesWithExtension: "ttf", subdirectory: nil) ?? [] {
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }()

    static func geist(size: CGFloat, weight: Weight = .regular, mono: Bool = false) -> Font {
        custom(geistName(weight, mono: mono), fixedSize: adjusted(size))
    }

    static func geist(_ style: TextStyle, weight: Weight = .regular, mono: Bool = false) -> Font {
        let size: CGFloat = switch style {
        case .caption2: 11
        case .caption: 12
        case .footnote: 13
        case .subheadline: 15
        default: 17
        }
        return custom(geistName(weight, mono: mono), size: adjusted(size), relativeTo: style)
    }

    private static func adjusted(_ size: CGFloat) -> CGFloat {
        size - min(1, max(0, (size - 12) / 5))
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
