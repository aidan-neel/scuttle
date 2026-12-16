import ScuttleCore
import ScuttleUI
import SwiftUI

@main
struct ScuttleApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @State private var store: ScuttleStore
    @State private var previousScenePhase: ScenePhase = .inactive
    private let isPreviewLaunch: Bool

    init() {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        let preview = args.contains("--preview-fixtures")
        let emptyBots = args.contains("--empty-bots")
        #else
        let preview = false
        let emptyBots = false
        #endif
        isPreviewLaunch = preview
        let initial = preview ? PreviewFixtures.makePopulatedStore() : ScuttleStore()
        if preview && emptyBots {
            for (envId, conn) in initial.connections {
                if let ws = conn.workspace {
                    var updated = conn
                    updated.workspace = WorkspaceSnapshot(
                        projects: ws.projects, threads: ws.threads, providers: ws.providers,
                        agents: [], issues: ws.issues, skills: ws.skills,
                        skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live
                    )
                    initial.connections[envId] = updated
                }
            }
        }
        _store = State(initialValue: initial)
    }

    var body: some Scene {
        WindowGroup {
            ScuttleRootView(store: store)
                .task {
                    guard !isPreviewLaunch else { return }
                    await store.hydrate()
                }
                .task(id: scenePhase) {
                    guard !isPreviewLaunch, scenePhase == .active else { return }
                    while !Task.isCancelled {
                        do { try await Task.sleep(for: .seconds(45)) } catch { return }
                        guard case .signedIn = store.auth else { continue }
                        await store.syncSettingsNow()
                        await store.refreshEnvironments(background: true)
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    let previous = previousScenePhase
                    previousScenePhase = phase
                    guard !isPreviewLaunch, phase == .active, store.auth.hasAccess else { return }
                    Task {
                        if previous == .background || previous == .inactive {
                            await store.handleBecameActive()
                        } else {
                            await store.refreshAccountAndWorkspaces()
                        }
                    }
                }
        }
    }
}
