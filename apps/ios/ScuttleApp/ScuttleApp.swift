import ScuttleCore
import ScuttleUI
import SwiftUI

@main
struct ScuttleApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var store: ScuttleStore
    private let isPreviewLaunch: Bool

    init() {
        #if DEBUG
        let preview = ProcessInfo.processInfo.arguments.contains("--preview-fixtures")
        #else
        let preview = false
        #endif
        isPreviewLaunch = preview
        _store = State(initialValue: preview ? PreviewFixtures.makePopulatedStore() : ScuttleStore())
    }

    var body: some Scene {
        WindowGroup {
            ScuttleRootView(store: store)
                .task {
                    guard !isPreviewLaunch else { return }
                    await store.hydrate()
                }
                .onChange(of: scenePhase) { _, phase in
                    guard !isPreviewLaunch, phase == .active, store.auth.hasAccess else { return }
                    Task { await store.refreshAccountAndWorkspaces() }
                }
        }
    }
}
