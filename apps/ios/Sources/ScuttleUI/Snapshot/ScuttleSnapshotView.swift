import ScuttleCore
import SwiftUI

public enum ScuttleSnapshotScene: Sendable, Equatable {
    case login
    case drawer
    case draft
    case thread(threadId: String)
    case environments
    case settings
}

/// A full-device render of one screen for `ImageRenderer`: an iPhone-sized frame with a
/// status bar, Dynamic Island, and home indicator, drawn without platform-backed views.
public struct ScuttleSnapshotView: View {
    static let insets = EdgeInsets(top: 54, leading: 0, bottom: 34, trailing: 0)
    public static let canvasSize = CGSize(width: 393, height: 852)

    let store: ScuttleStore
    let scene: ScuttleSnapshotScene

    public init(store: ScuttleStore, scene: ScuttleSnapshotScene) {
        self.store = store
        self.scene = scene
    }

    public var body: some View {
        let palette = ScuttlePalette.forTheme(store.preferences.theme)

        SnapshotDevice() {
            screen
        }
        .frame(width: Self.canvasSize.width, height: Self.canvasSize.height)
        .environment(\.palette, palette)
        .font(.geist(.body))
        .environment(\.isSnapshotRendering, true)
        .environment(\.colorScheme, palette.isDark ? .dark : .light)
    }

    @ViewBuilder
    private var screen: some View {
        switch scene {
        case .login:
            LoginScreen(store: store)
                .padding(Self.insets)
                .background(ScuttlePalette.forTheme(store.preferences.theme).chrome)
        case .draft:
            DrawerShell(store: store, preview: .draft(UUID()))
        case .thread(let id):
            DrawerShell(store: store, preview: .thread(id))
        case .drawer, .environments, .settings:
            let route = store.activeWorkspace.threads.first.map { ShellRoute.thread($0.id) } ?? .draft(UUID())
            let isSheet = scene != .drawer
            ZStack(alignment: .bottom) {
                if isSheet { Color.black }
                DrawerShell(store: store, preview: route, open: scene == .drawer)
                    .clipShape(RoundedRectangle(cornerRadius: isSheet ? 16 : 0, style: .continuous))
                    .scaleEffect(isSheet ? 0.94 : 1, anchor: .bottom)
                if isSheet {
                    Color.black.opacity(0.54)
                    Group {
                        if scene == .settings {
                            SettingsSheet(store: store)
                        } else {
                            EnvironmentsSheet(store: store)
                        }
                    }
                    .environment(WorkspacePreferences(store, snapshot: true))
                    .frame(height: scene == .settings ? 744 : 400)
                    .padding(.bottom, Self.insets.bottom)
                    .background(ScuttlePalette.forTheme(store.preferences.theme).panel)
                    .overlay(alignment: .top) {
                        Capsule().fill(.secondary).frame(width: 36, height: 5).padding(.top, 8)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 32, style: .continuous))
                    .padding(.horizontal, 8)
                }
            }
        }
    }
}

private struct SnapshotDevice<Content: View>: View {
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette

    var body: some View {
        content()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(alignment: .top) { statusBar }
            .overlay(alignment: .bottom) {
                Capsule().fill(palette.fg)
                    .frame(width: 134, height: 5)
                    .padding(.bottom, 8)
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
            .frame(height: ScuttleSnapshotView.insets.top)

            Capsule()
                .fill(Color.black)
                .frame(width: 124, height: 36)
                .padding(.top, 11)
        }
    }
}
