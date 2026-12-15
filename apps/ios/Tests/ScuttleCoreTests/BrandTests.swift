import CoreText
import ScuttleCore
import SwiftUI
import Testing
@testable import ScuttleUI

struct BrandTests {
    @MainActor @Test func sampleWorkspaceLoadsGeistWithoutSystemFontFallback() {
        _ = ScuttleSnapshotView(store: PreviewFixtures.makePopulatedStore(), scene: .draft).body

        for name in ["Geist-Regular", "Geist-Medium", "Geist-SemiBold", "Geist-Bold",
                     "GeistMono-Regular", "GeistMono-Medium", "GeistMono-SemiBold"] {
            let font = CTFontCreateWithName(name as CFString, 17, nil)
            #expect(CTFontCopyPostScriptName(font) as String == name)
        }
    }

    @Test func obsidianMatchesDesktopSignals() {
        let palette = ScuttlePalette.obsidian
        #expect(palette.success == Color(hex: 0x53AF65))
        #expect(palette.warning == Color(hex: 0xE4AD3C))
        #expect(palette.danger == Color(hex: 0xEC5B57))
    }
}
