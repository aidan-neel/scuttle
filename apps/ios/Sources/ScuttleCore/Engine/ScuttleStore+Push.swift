import Foundation

extension ScuttleStore {
    func restorePushState() {
        if let data = cache.readData(forKey: "push_enabled"),
           let saved = try? decoder.decode(Bool.self, from: data) {
            pushNotificationsEnabled = saved
        }
        if let data = cache.readData(forKey: "push_preferences"),
           let saved = try? decoder.decode(PushPreferences.self, from: data) {
            pushPreferences = saved
        }
    }

    func persistPushState() {
        let encoder = JSONEncoder()
        if let data = try? encoder.encode(pushPreferences) {
            cache.writeData(data, forKey: "push_preferences")
        }
        if let data = try? encoder.encode(pushNotificationsEnabled) {
            cache.writeData(data, forKey: "push_enabled")
        }
    }

    var pushDeviceTokenHex: String? {
        cache.readData(forKey: "push_device_token").flatMap { String(data: $0, encoding: .utf8) }
    }

    func savePushDeviceToken(_ hex: String) {
        cache.writeData(Data(hex.utf8), forKey: "push_device_token")
    }

    public func setPushNotificationsEnabled(_ enabled: Bool) async {
        pushNotificationsEnabled = enabled
        pushRegistrationError = nil
        persistPushState()
        if enabled {
            await pushNotificationService?.enableNotifications()
        } else {
            await pushNotificationService?.disableNotifications()
        }
    }

    public func updatePushPreferences(_ mutate: (inout PushPreferences) -> Void) async {
        mutate(&pushPreferences)
        persistPushState()
        if pushNotificationsEnabled {
            await pushNotificationService?.syncPreferences()
        }
    }
}
