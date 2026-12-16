import Foundation
#if canImport(UserNotifications)
import UserNotifications
#endif
#if os(iOS)
import UIKit
#endif

@MainActor
public final class PushNotificationService: NSObject {
    public weak var store: ScuttleStore?
    private var deviceTokenHex: String?

    public init(store: ScuttleStore) {
        self.store = store
        self.deviceTokenHex = store.pushDeviceTokenHex
        super.init()
        activate()
    }

    public func activate() {
        #if canImport(UserNotifications)
        notificationCenter?.delegate = self
        #endif
    }

    #if canImport(UserNotifications)
    private var notificationCenter: UNUserNotificationCenter? {
        guard Bundle.main.bundleURL.pathExtension == "app" else { return nil }
        return UNUserNotificationCenter.current()
    }
    #endif

    public nonisolated static func hexString(from data: Data) -> String {
        data.map { String(format: "%02x", Int($0)) }.joined()
    }

    public nonisolated static var apnsEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    public static var deviceName: String? {
        #if os(iOS)
        let name = UIDevice.current.name
        #else
        let name = ProcessInfo.processInfo.hostName
        #endif
        let trimmed = String(name.prefix(120))
        return trimmed.isEmpty ? nil : trimmed
    }

    public func handleSignIn() async {
        guard let store, case .signedIn = store.auth else { return }
        let granted = await requestAuthorization()
        guard granted else { return }
        registerForRemoteNotifications()
        guard store.pushNotificationsEnabled else { return }
        if let token = deviceTokenHex ?? store.pushDeviceTokenHex {
            try? await registerDeviceTokenHex(token)
        }
    }

    public func handleSessionChanged() async {
        guard let store, case .signedIn = store.auth else {
            return
        }
        guard store.pushNotificationsEnabled else { return }
        let granted = await requestAuthorization()
        guard granted else { return }
        registerForRemoteNotifications()
        if let token = deviceTokenHex ?? store.pushDeviceTokenHex {
            try? await registerDeviceTokenHex(token)
        }
    }

    public func enableNotifications() async {
        guard let store else { return }
        let granted = await requestAuthorization()
        guard granted else {
            store.pushNotificationsEnabled = false
            store.persistPushState()
            store.pushRegistrationError = "Enable notifications for Scuttle in iOS Settings."
            return
        }
        store.pushRegistrationError = nil
        registerForRemoteNotifications()
        if let token = deviceTokenHex ?? store.pushDeviceTokenHex {
            do {
                try await registerDeviceTokenHex(token)
            } catch {
                store.pushRegistrationError = error.localizedDescription
            }
        }
    }

    public func disableNotifications() async {
        await unregisterCurrentDevice()
    }

    public func syncPreferences() async {
        guard let store, store.pushNotificationsEnabled, case .signedIn = store.auth else { return }
        guard let token = deviceTokenHex ?? store.pushDeviceTokenHex else { return }
        try? await registerDeviceTokenHex(token)
    }

    public func handleDeviceToken(_ data: Data) {
        let hex = Self.hexString(from: data).lowercased()
        deviceTokenHex = hex
        store?.savePushDeviceToken(hex)
        guard store?.pushNotificationsEnabled == true else { return }
        Task { [weak self] in
            guard let self else { return }
            do {
                try await self.registerDeviceTokenHex(hex)
            } catch {
                self.store?.pushRegistrationError = error.localizedDescription
            }
        }
    }

    public func registrationDidFail(_ message: String) {
        store?.pushRegistrationError = message
    }

    public func registerDeviceTokenHex(_ hex: String) async throws {
        guard let store else {
            throw APIError(statusCode: 0, message: "Notifications are unavailable.")
        }
        guard case .signedIn(_, let token, _) = store.auth else {
            throw APIError(statusCode: 401, message: "Sign in to enable notifications.")
        }
        let normalized = hex.lowercased()
        let payload = RegisterPushDevicePayload(
            deviceToken: normalized,
            platform: "ios",
            apnsEnvironment: Self.apnsEnvironment,
            deviceName: Self.deviceName,
            preferences: store.pushPreferences
        )
        try await store.makeConnectClient().registerPushDevice(token: token, payload: payload)
        deviceTokenHex = normalized
        store.savePushDeviceToken(normalized)
        store.pushRegistrationError = nil
    }

    public func unregisterCurrentDevice() async {
        guard let store, case .signedIn(_, let token, _) = store.auth,
              let hex = deviceTokenHex ?? store.pushDeviceTokenHex else { return }
        try? await store.makeConnectClient().unregisterPushDevice(token: token, deviceToken: hex)
    }

    public func handleLiveEvent(
        _ event: ServerPushEvent,
        environmentId: String,
        activeEnvironmentId: String?,
        activeThreadId: String?
    ) {
        guard let store, store.pushNotificationsEnabled else { return }
        let isViewing: (String) -> Bool = { threadId in
            environmentId == activeEnvironmentId && activeThreadId == threadId
        }

        switch event {
        case .approvalUpdated(let approval) where approval.isPending:
            guard !isViewing(approval.threadId) else { return }
            Task {
                await self.scheduleLocalAttentionNotification(
                    title: "Approval needed",
                    body: approval.title,
                    category: .approval,
                    environmentId: environmentId,
                    threadId: approval.threadId,
                    agentId: nil
                )
            }
        case .delegationQuestionUpserted(let question) where question.isPending:
            guard !isViewing(question.parentThreadId) else { return }
            Task {
                await self.scheduleLocalAttentionNotification(
                    title: "Worker question",
                    body: question.question,
                    category: .question,
                    environmentId: environmentId,
                    threadId: question.parentThreadId,
                    agentId: question.agentId
                )
            }
        case .turnUpserted(let turn) where Self.isFailedTurn(turn):
            guard !isViewing(turn.threadId) else { return }
            Task {
                await self.scheduleLocalAttentionNotification(
                    title: "Turn failed",
                    body: turn.error ?? "The turn stopped with an error.",
                    category: .turnFailed,
                    environmentId: environmentId,
                    threadId: turn.threadId,
                    agentId: nil
                )
            }
        default:
            break
        }
    }

    public func scheduleLocalAttentionNotification(
        title: String,
        body: String,
        category: PushNotificationCategory,
        environmentId: String?,
        threadId: String?,
        agentId: String?
    ) async {
        guard let store else { return }
        guard store.pushPreferences[keyPath: category.preferenceKeyPath] else { return }
        #if canImport(UserNotifications)
        guard let center = notificationCenter else { return }
        let content = UNMutableNotificationContent()
        content.title = String(title.prefix(140))
        content.body = String(body.prefix(400))
        content.sound = .default
        var userInfo: [AnyHashable: Any] = ["category": category.rawValue]
        if let environmentId { userInfo["environmentId"] = environmentId }
        if let threadId { userInfo["threadId"] = threadId }
        if let agentId { userInfo["agentId"] = agentId }
        content.userInfo = userInfo
        let request = UNNotificationRequest(
            identifier: threadId.map { "thread-\($0)" } ?? UUID().uuidString,
            content: content,
            trigger: nil
        )
        try? await center.add(request)
        #endif
    }

    private func openPayload(_ payload: PushNotificationPayload) async {
        guard let store else { return }
        await store.openPushNotificationTarget(payload)
    }

    private static func isFailedTurn(_ turn: ThreadTurn) -> Bool {
        if turn.status == "failed" || turn.status == "error" { return true }
        return turn.error != nil && turn.status != "running" && turn.status != "completed"
    }

    private func requestAuthorization() async -> Bool {
        #if canImport(UserNotifications)
        guard let center = notificationCenter else { return false }
        do {
            return try await center.requestAuthorization(options: [.alert, .badge, .sound])
        } catch {
            return false
        }
        #else
        return false
        #endif
    }

    private func registerForRemoteNotifications() {
        #if os(iOS)
        UIApplication.shared.registerForRemoteNotifications()
        #endif
    }
}

#if canImport(UserNotifications)
extension PushNotificationService: UNUserNotificationCenterDelegate {
    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound, .badge])
    }

    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let payload = PushNotificationPayload(
            userInfo: response.notification.request.content.userInfo)
        if let payload {
            Task { @MainActor [weak self] in
                await self?.openPayload(payload)
            }
        }
        completionHandler()
    }
}
#endif
