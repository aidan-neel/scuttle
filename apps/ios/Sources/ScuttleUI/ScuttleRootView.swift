import ScuttleCore
import SwiftUI

public struct ScuttleRootView: View {
    let store: ScuttleStore

    public init(store: ScuttleStore) {
        self.store = store
    }

    public var body: some View {
        let palette = ScuttlePalette.forTheme(store.preferences.theme)

        content
            .environment(\.palette, palette)
            .font(.geist(.body))
            .environment(\.hapticsEnabled, store.preferences.hapticsEnabled)
            .preferredColorScheme(palette.isDark ? .dark : .light)
            .tint(palette.accent)
            .animation(Motion.gentle, value: store.auth.hasAccess)
    }

    @ViewBuilder
    private var content: some View {
        switch store.auth {
        case .hydrating:
            LaunchView()
        case .signedOut, .devicePending:
            LoginScreen(store: store)
                .transition(.opacity)
        case .signedIn, .directOnly:
            DrawerShell(store: store)
                .transition(.opacity)
        }
    }
}

private struct LaunchView: View {
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 18) {
            ScuttleMarkView(size: 40)
            ActivitySpinner(size: 14, color: palette.fgFaint)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.chrome.ignoresSafeArea())
    }
}
