import ScuttleCore
import SwiftUI

/// The app's root: launch, sign-in, or the tabbed shell, themed from the user's preferences.
public struct ScuttleRootView: View {
    let store: ScuttleStore

    public init(store: ScuttleStore) {
        self.store = store
    }

    public var body: some View {
        let palette = ScuttlePalette.forTheme(store.preferences.theme)

        content
            .environment(\.palette, palette)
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
            MainShell(store: store)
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

private struct MainShell: View {
    let store: ScuttleStore

    @State private var selection = ScuttleTab.inbox
    @State private var inboxPath: [String] = []

    var body: some View {
        ShellFrame(store: store, selection: $selection, showsTabBar: selection != .inbox || inboxPath.isEmpty) {
            switch selection {
            case .inbox:
                NavigationStack(path: $inboxPath) {
                    InboxScreen(store: store) { inboxPath.append($0) }
                        .hiddenNavigationBar()
                        .navigationDestination(for: String.self) { threadId in
                            ThreadScreen(store: store, threadId: threadId)
                        }
                }
            case .machines:
                MachinesScreen(store: store)
            case .settings:
                SettingsScreen(store: store)
            }
        }
    }
}

/// The floating chrome every signed-in screen shares: the glass tab bar and the optional
/// performance readout. Snapshots use it directly because they cannot host navigation stacks.
struct ShellFrame<Content: View>: View {
    let store: ScuttleStore
    @Binding var selection: ScuttleTab
    let showsTabBar: Bool
    @ViewBuilder var content: () -> Content

    var body: some View {
        ZStack(alignment: .bottom) {
            content()
                .frame(maxWidth: .infinity, maxHeight: .infinity)

            if showsTabBar {
                VStack(spacing: 10) {
                    if store.preferences.showPerfHud {
                        PerfHudPill(perf: store.perf)
                            .transition(.opacity)
                    }
                    FloatingTabBar(selection: $selection, store: store)
                }
                .padding(.bottom, 6)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(Motion.snappy, value: showsTabBar)
    }
}
