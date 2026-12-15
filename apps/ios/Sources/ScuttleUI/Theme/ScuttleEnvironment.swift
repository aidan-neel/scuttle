import SwiftUI

#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif

private struct PaletteKey: EnvironmentKey {
    static let defaultValue = ScuttlePalette.obsidian
}

private struct SnapshotRenderingKey: EnvironmentKey {
    static let defaultValue = false
}

private struct HapticsEnabledKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    @Entry var scuttlePressed = false

    var palette: ScuttlePalette {
        get { self[PaletteKey.self] }
        set { self[PaletteKey.self] = newValue }
    }

    /// True while `ImageRenderer` draws a screen, which cannot host platform-backed views
    /// such as scroll views, text fields, or materials.
    var isSnapshotRendering: Bool {
        get { self[SnapshotRenderingKey.self] }
        set { self[SnapshotRenderingKey.self] = newValue }
    }

    var hapticsEnabled: Bool {
        get { self[HapticsEnabledKey.self] }
        set { self[HapticsEnabledKey.self] = newValue }
    }
}

extension Duration {
    var milliseconds: Double {
        Double(components.seconds) * 1000 + Double(components.attoseconds) / 1e15
    }
}

enum Motion {
    static var press: Animation { .timingCurve(0.32, 0.05, 0.32, 1, duration: 0.205) }
    static var release: Animation { .spring(duration: 0.44, bounce: 0.09) }
    static var openDrawer: Animation { .smooth(duration: 0.24) }
    static var settleDrawer: Animation { .smooth(duration: 0.28) }
    static var composer: Animation { .smooth(duration: 0.4) }
    static var snappy: Animation { .spring(response: 0.32, dampingFraction: 0.82) }
    static var gentle: Animation { .spring(response: 0.42, dampingFraction: 0.88) }
}

@MainActor
enum Haptics {
    #if os(iOS)
    private static let selectionGenerator = UISelectionFeedbackGenerator()
    private static let lightImpactGenerator = UIImpactFeedbackGenerator(style: .light)
    private static let notificationGenerator = UINotificationFeedbackGenerator()
    #endif

    static func selection(enabled: Bool) {
        #if os(iOS)
        guard enabled else { return }
        selectionGenerator.selectionChanged()
        #endif
    }

    static func tap(enabled: Bool) {
        #if os(iOS)
        guard enabled else { return }
        lightImpactGenerator.impactOccurred()
        #endif
    }

    static func success(enabled: Bool) {
        #if os(iOS)
        guard enabled else { return }
        notificationGenerator.notificationOccurred(.success)
        #endif
    }

    static func warning(enabled: Bool) {
        #if os(iOS)
        guard enabled else { return }
        notificationGenerator.notificationOccurred(.warning)
        #endif
    }
}

@MainActor
enum Clipboard {
    static func copy(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #elseif os(macOS)
        let pasteboard = NSPasteboard.general
        _ = pasteboard.clearContents()
        _ = pasteboard.setString(text, forType: .string)
        #endif
    }
}

@MainActor
enum Keyboard {
    static func dismiss() {
        #if os(iOS)
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        #endif
    }
}
