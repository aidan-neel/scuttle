import Foundation

extension ScuttleStore {
    public func hydrate() async {
        let clock = ContinuousClock()
        let started = clock.now

        if let data = cache.readData(forKey: "preferences"),
           let saved = try? decoder.decode(UserPreferences.self, from: data) {
            preferences = saved
        }
        if let data = cache.readData(forKey: "environments"),
           let saved = try? decoder.decode([LinkedEnvironment].self, from: data) {
            environments = saved
        }
        if let data = cache.readData(forKey: "active_env_id"),
           let savedId = String(data: data, encoding: .utf8), !savedId.isEmpty {
            activeEnvironmentId = savedId
        } else {
            activeEnvironmentId = environments.first?.id
        }

        for env in environments {
            var cachedWs: WorkspaceSnapshot?
            if env.id == activeEnvironmentId,
               let wsData = cache.readData(forKey: "workspace_\(env.id)") {
                cachedWs = try? decoder.decode(WorkspaceSnapshot.self, from: wsData)
                perfTracker.recordCacheAccess(hit: cachedWs != nil)
            }
            setConnection(
                makeConnectionState(for: env, workspace: cachedWs),
                for: env.id,
                invalidatesThreads: cachedWs != nil,
                clearsLiveOverrides: true
            )
        }

        if let sessionData = cache.readData(forKey: "auth_session"),
           let session = try? decoder.decode(PersistedSession.self, from: sessionData) {
            if session.kind == "signed-in",
               let user = session.user,
               let token = cache.readSecret(forKey: "session_token") {
                auth = .signedIn(user: user, sessionToken: token, connectURL: session.connectURL ?? preferences.connectURL)
            } else if session.kind == "direct-only", let url = session.directURL {
                auth = .directOnly(directURL: url, label: session.label ?? url)
            } else {
                auth = .signedOut
            }
        } else {
            auth = .signedOut
        }

        recordPerf("cache.hydrate", since: started, clock: clock)

        switch auth {
        case .signedIn:
            Task { await self.refreshEnvironments() }
            Task { await self.pullSyncedSettings() }
        case .directOnly:
            if let env = activeEnvironment {
                Task { await self.refreshWorkspace(for: env) }
            }
        default:
            break
        }
    }

    public func signInWithPassword(email: String, password: String) async throws {
        let clock = ContinuousClock()
        let started = clock.now
        let res = try await makeConnectClient().loginWithPassword(email: email, password: password)
        await completeSignIn(token: res.sessionToken, user: res.user)
        recordPerf("auth.login", since: started, clock: clock)
    }

    public func signUpWithPassword(email: String, password: String, name: String? = nil) async throws {
        let clock = ContinuousClock()
        let started = clock.now
        let res = try await makeConnectClient().signUpWithPassword(email: email, password: password, name: name)
        await completeSignIn(token: res.sessionToken, user: res.user)
        recordPerf("auth.signup", since: started, clock: clock)
    }

    public func startGithubDeviceSignIn() async throws -> DeviceStartResponse {
        cancelDeviceSignIn()
        let client = makeConnectClient()
        let started = try await client.startDeviceAuth()
        auth = .devicePending(
            userCode: started.userCode,
            verificationUri: started.verificationUri,
            verificationUriComplete: started.verificationUriComplete
        )

        devicePollTask = Task { [weak self] in
            var interval = max(1.0, started.intervalSeconds)
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(interval))
                if Task.isCancelled { break }
                guard let self else { break }
                do {
                    let polled = try await client.pollDeviceAuth(deviceCode: started.deviceCode)
                    switch polled {
                    case .approved(let token, let user):
                        await self.completeSignIn(token: token, user: user)
                        return
                    case .expired:
                        self.auth = .signedOut
                        return
                    case .pending(let nextInterval):
                        interval = max(1.0, nextInterval)
                    }
                } catch {
                    interval = 3.0
                }
            }
        }
        return started
    }

    public func cancelDeviceSignIn() {
        devicePollTask?.cancel()
        devicePollTask = nil
        if case .devicePending = auth { auth = .signedOut }
    }

    public func connectDirectServer(url rawURL: String, label: String? = nil) async throws {
        let clock = ContinuousClock()
        let started = clock.now
        let clean = URLNormalization.cleanBase(rawURL)
        guard let parsed = URL(string: clean), let host = parsed.host else {
            throw APIError(statusCode: 0, message: "Enter a valid http:// or https:// server URL.")
        }
        let display = (label?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? host
        let nowISO = Formatting.iso8601String()
        let directEnv = LinkedEnvironment(
            id: "direct:\(clean)",
            name: display,
            hostname: host,
            os: "other",
            arch: "unknown",
            scuttleVersion: "direct",
            status: "online",
            localServer: "up",
            lastSeenAt: nowISO,
            createdAt: nowISO,
            reachability: clean,
            relayConnected: false,
            isCustomDirect: true
        )

        if case .signedIn = auth {
            environments.removeAll { $0.id == directEnv.id }
            environments.append(directEnv)
        } else {
            environments = [directEnv]
            auth = .directOnly(directURL: clean, label: display)
            cache.removeSecret(forKey: "session_token")
            let session = PersistedSession(kind: "direct-only", user: nil, connectURL: nil, directURL: clean, label: display)
            persistEncoded(session, forKey: "auth_session")
        }

        activeEnvironmentId = directEnv.id
        setConnection(makeConnectionState(for: directEnv, workspace: nil), for: directEnv.id, invalidatesThreads: true, clearsLiveOverrides: true)
        persistEnvironments()
        await refreshWorkspace(for: directEnv)
        recordPerf("env.directConnect", since: started, clock: clock)
    }

    public func signOut() async {
        cancelDeviceSignIn()
        if case .signedIn(_, let token, _) = auth {
            try? await makeConnectClient().logout(token: token)
        }
        await wsManager?.disconnectAll()
        envClients.removeAll()
        cache.removeSecret(forKey: "session_token")
        cacheWriter.remove(forKey: "auth_session")
        cacheWriter.remove(forKey: "environments")
        cacheWriter.remove(forKey: "active_env_id")
        auth = .signedOut
        environments = []
        activeEnvironmentId = nil
        connections = [:]
        threadDetails = [:]
        cachedThreadIndex = nil
        liveOverrides.removeAll()
    }

    public func updatePreferences(_ mutate: (inout UserPreferences) -> Void) {
        let clock = ContinuousClock()
        let started = clock.now
        let previousTheme = preferences.theme
        let previousShowPerfHud = preferences.showPerfHud
        mutate(&preferences)
        recordPerf("prefs.update", since: started, clock: clock)
        if preferences.showPerfHud && !previousShowPerfHud {
            bumpPerfVersion()
        }
        persistEncoded(preferences, forKey: "preferences")
        if preferences.theme != previousTheme {
            let themeRaw = preferences.theme.rawValue
            Task { await self.pushSyncedTheme(themeRaw) }
        }
    }

    func completeSignIn(token: String, user: CloudUser) async {
        cache.writeSecret(token, forKey: "session_token")
        let session = PersistedSession(kind: "signed-in", user: user, connectURL: preferences.connectURL, directURL: nil, label: nil)
        persistEncoded(session, forKey: "auth_session")
        auth = .signedIn(user: user, sessionToken: token, connectURL: preferences.connectURL)
        await refreshEnvironments()
        Task { await self.pullSyncedSettings() }
    }

    func pullSyncedSettings() async {
        guard case .signedIn(_, let token, _) = auth else { return }
        guard let snap = try? await makeConnectClient().getSettings(token: token) else { return }
        settingsVersion = snap.version
        if let raw = snap.settings.theme, let theme = ScuttleThemeID(rawValue: raw) {
            preferences.theme = theme
            persistEncoded(preferences, forKey: "preferences")
        }
    }

    func pushSyncedTheme(_ themeRaw: String) async {
        guard case .signedIn(_, let token, _) = auth else { return }
        let client = makeConnectClient()
        guard let current = try? await client.getSettings(token: token) else { return }
        settingsVersion = current.version
        var merged = current.settings
        merged.theme = themeRaw
        if let saved = try? await client.putSettings(token: token, baseVersion: settingsVersion, settings: merged) {
            settingsVersion = saved.version
        }
    }
}
