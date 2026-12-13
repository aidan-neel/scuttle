import ScuttleCore
import SwiftUI

public enum ScuttleSnapshotScene: Sendable, Equatable {
    case login
    case inbox
    case thread(threadId: String)
    case machines
    case settings
}

/// A full-device render of one screen for `ImageRenderer`: an iPhone-sized frame with a
/// status bar, Dynamic Island, and home indicator, drawn without platform-backed views.
public struct ScuttleSnapshotView: View {
    public static let canvasSize = CGSize(width: 393, height: 852)

    let store: ScuttleStore
    let scene: ScuttleSnapshotScene

    public init(store: ScuttleStore, scene: ScuttleSnapshotScene) {
        self.store = store
        self.scene = scene
    }

    public var body: some View {
        let palette = ScuttlePalette.forTheme(store.preferences.theme)

        SnapshotDevice(background: scene == .login ? palette.chrome : palette.canvas) {
            screen
        }
        .frame(width: Self.canvasSize.width, height: Self.canvasSize.height)
        .environment(\.palette, palette)
        .environment(\.isSnapshotRendering, true)
        .environment(\.colorScheme, palette.isDark ? .dark : .light)
    }

    @ViewBuilder
    private var screen: some View {
        switch scene {
        case .login:
            LoginScreen(store: store)
        case .inbox:
            ShellFrame(store: store, selection: .constant(.inbox), showsTabBar: true) {
                InboxScreen(store: store) { _ in }
            }
        case .thread(let threadId):
            ThreadScreen(store: store, threadId: threadId)
        case .machines:
            ShellFrame(store: store, selection: .constant(.machines), showsTabBar: true) {
                MachinesScreen(store: store)
            }
        case .settings:
            ShellFrame(store: store, selection: .constant(.settings), showsTabBar: true) {
                SettingsScreen(store: store)
            }
        }
    }
}

private struct SnapshotDevice<Content: View>: View {
    let background: Color
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette

    private let statusBarHeight: CGFloat = 54
    private let homeIndicatorHeight: CGFloat = 34

    var body: some View {
        ZStack(alignment: .top) {
            background

            VStack(spacing: 0) {
                Color.clear.frame(height: statusBarHeight)
                content()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                Color.clear.frame(height: homeIndicatorHeight)
            }

            statusBar

            VStack {
                Spacer()
                Capsule()
                    .fill(palette.fg)
                    .frame(width: 134, height: 5)
                    .padding(.bottom, 8)
            }
        }
        .clipped()
    }

    private var statusBar: some View {
        ZStack(alignment: .top) {
            HStack {
                Text("9:41")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: 96)
                Spacer()
                HStack(spacing: 6) {
                    Image(systemName: "cellularbars")
                    Image(systemName: "wifi")
                    Image(systemName: "battery.100")
                        .font(.system(size: 20, weight: .regular))
                }
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 96)
            }
            .foregroundStyle(palette.fg)
            .padding(.horizontal, 16)
            .frame(height: statusBarHeight)

            Capsule()
                .fill(Color.black)
                .frame(width: 124, height: 36)
                .padding(.top, 11)
        }
    }
}
