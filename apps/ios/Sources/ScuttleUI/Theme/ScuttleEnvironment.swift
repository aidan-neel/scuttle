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

extension View {
    @ViewBuilder
    func hiddenNavigationBar() -> some View {
        #if os(iOS)
        self.toolbar(.hidden, for: .navigationBar)
        #else
        self
        #endif
    }
}

#if os(iOS)
/// Hiding the navigation bar also disables UIKit's edge-swipe back gesture; re-enable it
/// whenever there is a screen to pop back to.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        viewControllers.count > 1
    }
}
#endif
