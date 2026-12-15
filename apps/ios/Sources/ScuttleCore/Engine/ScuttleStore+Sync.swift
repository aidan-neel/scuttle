import Foundation

extension ScuttleStore {
    private var settingsQueueKey: String? {
        guard case .signedIn(let user, _, let url) = auth else { return nil }
        return "pending_settings_\(url)_\(user.id)"
    }

    func restorePendingSettings() {
        guard let key = settingsQueueKey else { return }
        pendingSettings = cache.readData(forKey: key).flatMap {
            try? decoder.decode(SyncedSettings.self, from: $0)
        } ?? SyncedSettings()
    }

    func queueSettingsChanges(since previous: UserPreferences) {
        guard let key = settingsQueueKey else { return }
        let before = pendingSettings
        if previous.theme != preferences.theme { pendingSettings.theme = preferences.theme.rawValue }
        if previous.activeTurnDispatch != preferences.activeTurnDispatch {
            pendingSettings.activeTurnDispatch = preferences.activeTurnDispatch
        }
        if previous.notifyOnTurnComplete != preferences.notifyOnTurnComplete {
            pendingSettings.notifyOnTurnComplete = preferences.notifyOnTurnComplete
        }
        if previous.favoriteModels != preferences.favoriteModels {
            pendingSettings.favoriteModels = Array(preferences.favoriteModels.prefix(200))
        }
        guard pendingSettings != before else { return }
        persistEncoded(pendingSettings, forKey: key)
        if !settingsSyncing { Task { await self.pullSyncedSettings() } }
    }

    func pullSyncedSettings() async {
        guard case .signedIn(_, let token, _) = auth, let key = settingsQueueKey, !settingsSyncing else { return }
        let generation = syncGeneration
        let client = makeConnectClient()
        settingsSyncing = true
        settingsSyncError = nil
        defer {
            if generation == syncGeneration { settingsSyncing = false }
        }

        var conflicts = 0
        while generation == syncGeneration {
            do {
                var snapshot = try await client.getSettings(token: token)
                guard generation == syncGeneration else { return }
                let edits = pendingSettings
                let merged = snapshot.settings.applying(edits)
                if merged != snapshot.settings {
                    snapshot = try await client.putSettings(token: token, baseVersion: snapshot.version, settings: merged)
                    guard generation == syncGeneration else { return }
                }
                guard edits == pendingSettings else { continue }
                pendingSettings = SyncedSettings()
                if edits != pendingSettings { cacheWriter.remove(forKey: key) }
                applyRemoteSettings(snapshot)
                return
            } catch let error as APIError where error.statusCode == 409 && conflicts < 2 {
                conflicts += 1
            } catch {
                if generation == syncGeneration { settingsSyncError = error.localizedDescription }
                return
            }
        }
    }

    private func applyRemoteSettings(_ snap: SettingsSnapshot) {
        lastSettingsSyncAt = snap.updatedAt ?? Formatting.iso8601String()
        let settings = snap.settings
        var next = preferences
        if let raw = settings.theme, let theme = ScuttleThemeID(rawValue: raw) { next.theme = theme }
        if let dispatch = settings.activeTurnDispatch { next.activeTurnDispatch = dispatch }
        if let notify = settings.notifyOnTurnComplete { next.notifyOnTurnComplete = notify }
        if let favorites = settings.favoriteModels { next.favoriteModels = favorites }
        next.sansFont = settings.sansFont
        next.displayFont = settings.displayFont
        next.monoFont = settings.monoFont
        next.ditherBackground = settings.ditherBackground
        next.enterBehavior = settings.enterBehavior
        next.notifyOnlyWhenUnfocused = settings.notifyOnlyWhenUnfocused

        guard next != preferences else { return }
        preferences = next
        persistEncoded(next, forKey: "preferences")
    }
}

private extension SyncedSettings {
    func applying(_ edits: SyncedSettings) -> SyncedSettings {
        var result = self
        if let theme = edits.theme { result.theme = theme }
        if let dispatch = edits.activeTurnDispatch { result.activeTurnDispatch = dispatch }
        if let notify = edits.notifyOnTurnComplete { result.notifyOnTurnComplete = notify }
        if let favorites = edits.favoriteModels { result.favoriteModels = favorites }
        return result
    }
}
