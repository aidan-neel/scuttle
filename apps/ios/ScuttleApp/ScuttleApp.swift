import ScuttleCore
import ScuttleUI
import SwiftUI
import UIKit

@main
struct ScuttleApp: App {
    @UIApplicationDelegateAdaptor(ScuttleAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var store: ScuttleStore
    @State private var pushService: PushNotificationService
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
                        skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live,
                        globalAgentContext: ws.globalAgentContext, delegations: ws.delegations,
                        delegationQuestions: ws.delegationQuestions
                    )
                    initial.connections[envId] = updated
                }
            }
        }
        let push = PushNotificationService(store: initial)
        initial.pushNotificationService = push
        _store = State(initialValue: initial)
        _pushService = State(initialValue: push)
    }

    var body: some Scene {
        WindowGroup {
            ScuttleRootView(store: store)
                .task {
                    guard !isPreviewLaunch else { return }
                    appDelegate.configure(store: store, pushService: pushService)
                    await store.hydrate()
                    if case .signedIn = store.auth {
                        await pushService.handleSignIn()
                    } else {
                        await pushService.handleSessionChanged()
                    }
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
                    guard !isPreviewLaunch else { return }
                    if phase == .background {
                        Task { await store.handleEnteredBackground() }
                        return
                    }
                    guard phase == .active, store.auth.hasAccess else { return }
                    Task {
                        if previous == .background || previous == .inactive {
                            await store.handleBecameActive()
                        } else {
                            await store.refreshAccountAndWorkspaces()
                        }
                        await pushService.handleSessionChanged()
                    }
                }
        }
    }
}

@MainActor
final class ScuttleAppDelegate: NSObject, UIApplicationDelegate {
    private weak var store: ScuttleStore?
    private weak var pushService: PushNotificationService?
    private var pendingDeviceToken: Data?
    private var pendingFailure: String?
    private var pendingUserInfo: [AnyHashable: Any]?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        if let userInfo = launchOptions?[.remoteNotification] as? [AnyHashable: Any] {
            pendingUserInfo = userInfo
        }
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        guard let pushService else {
            pendingDeviceToken = deviceToken
            return
        }
        pushService.handleDeviceToken(deviceToken)
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        let message = error.localizedDescription
        if let pushService {
            pushService.registrationDidFail(message)
        } else {
            pendingFailure = message
        }
        store?.pushRegistrationError = message
    }

    func configure(store: ScuttleStore, pushService: PushNotificationService) {
        self.store = store
        self.pushService = pushService
        pushService.activate()

        if let pendingDeviceToken {
            self.pendingDeviceToken = nil
            pushService.handleDeviceToken(pendingDeviceToken)
        }
        if let pendingFailure {
            self.pendingFailure = nil
            pushService.registrationDidFail(pendingFailure)
        }
        if let pendingUserInfo {
            self.pendingUserInfo = nil
            if let payload = PushNotificationPayload(userInfo: pendingUserInfo) {
                Task { await store.openPushNotificationTarget(payload) }
            }
        }
    }
}
