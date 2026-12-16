import Foundation

final class ReconnectState {
    var openThreadId: String?
    var pathMonitor: (any NetworkPathMonitoring)?
}

extension ScuttleStore {
    var openThreadId: String? {
        get { reconnectState.openThreadId }
        set { reconnectState.openThreadId = newValue }
    }

    func configurePathMonitor(explicit: (any NetworkPathMonitoring)?) {
        let monitor: (any NetworkPathMonitoring)?
        if let explicit {
            monitor = explicit
        } else if wsManager != nil {
            monitor = NetworkPathMonitor()
        } else {
            monitor = nil
        }
        reconnectState.pathMonitor = monitor
        monitor?.start { [weak self] in
            Task { [weak self] in
                await self?.handleNetworkPathChanged()
            }
        }
    }

    public func reconnectEnvironment(_ envId: String) async {
        guard auth.hasAccess else { return }
        let session = auth
        await racer.clearNegativeCache()
        envClients.removeValue(forKey: envId)
        clearConnectionError(for: envId)
        await wsManager?.disconnect(environmentId: envId)
        guard session == auth, !Task.isCancelled else { return }

        if case .signedIn(_, let token, _) = auth {
            do {
                let fetched = try await makeConnectClient().listEnvironments(token: token)
                guard session == auth, !Task.isCancelled else { return }
                await applyFetchedEnvironments(fetched)
            } catch {
                guard session == auth, !Task.isCancelled else { return }
                environmentsError = error.localizedDescription
            }
        }

        guard session == auth, !Task.isCancelled else { return }
        guard let env = environments.first(where: { $0.id == envId }) else { return }
        if connections[envId] == nil {
            setConnection(makeConnectionState(for: env, workspace: nil), for: envId, invalidatesThreads: false)
        }
        let client = await resolveClient(for: env)
        guard session == auth, !Task.isCancelled else { return }
        guard client != nil else {
            if var state = connections[envId] {
                state.lastError = connectionError(for: env).message
                state.refreshing = false
                setConnection(state, for: envId, invalidatesThreads: false)
            }
            return
        }
        await refreshWorkspace(for: env)
        guard session == auth, !Task.isCancelled else { return }
        await reloadOpenThreadIfNeeded(for: envId)
    }

    public func reconnectAll(clearCache: Bool = true) async {
        guard auth.hasAccess else { return }
        let session = auth
        if clearCache {
            await racer.clearNegativeCache()
        }
        envClients.removeAll()
        for envId in Array(connections.keys) {
            clearConnectionError(for: envId)
        }
        await wsManager?.disconnectAll()
        guard session == auth, !Task.isCancelled else { return }

        if case .signedIn = auth {
            await refreshEnvironments()
            guard session == auth, !Task.isCancelled else { return }
            let missing = environments.filter { env in
                envClients[env.id] == nil
                    && (env.id == activeEnvironmentId || env.isOnline || env.reachability != nil)
            }
            for env in missing {
                guard session == auth, !Task.isCancelled else { return }
                let client = await resolveClient(for: env)
                guard session == auth, !Task.isCancelled else { return }
                if client != nil {
                    await refreshWorkspace(for: env)
                }
            }
        } else {
            let targets = environments.filter {
                $0.id == activeEnvironmentId || connections[$0.id]?.workspace != nil
            }
            for env in targets {
                guard session == auth, !Task.isCancelled else { return }
                let client = await resolveClient(for: env)
                guard session == auth, !Task.isCancelled else { return }
                if client != nil {
                    await refreshWorkspace(for: env)
                }
            }
        }
        guard session == auth, !Task.isCancelled else { return }
        if let active = activeEnvironmentId {
            await reloadOpenThreadIfNeeded(for: active)
        }
    }

    public func handleBecameActive() async {
        guard auth.hasAccess else { return }
        await reconnectAll(clearCache: true)
        if case .signedIn = auth {
            await pullSyncedSettings()
        }
    }

    func handleNetworkPathChanged() async {
        guard auth.hasAccess else { return }
        await reconnectAll(clearCache: true)
    }

    private func clearConnectionError(for envId: String) {
        guard var state = connections[envId] else { return }
        state.lastError = nil
        state.transport = state.transport.withSocketState(connected: false, reconnectAttempt: 0)
        setConnection(state, for: envId, invalidatesThreads: false)
    }

    private func applyFetchedEnvironments(_ fetched: [LinkedEnvironment]) async {
        let custom = environments.filter { $0.isCustomDirect == true }
        let merged = fetched + custom
        let previous = environments
        environments = merged
        environmentsError = nil
        hasCheckedEnvironments = true
        for old in previous {
            let current = merged.first { $0.id == old.id }
            if current == nil || current?.reachability != old.reachability || current?.isOnline != old.isOnline {
                envClients.removeValue(forKey: old.id)
                await wsManager?.disconnect(environmentId: old.id)
                if current == nil {
                    connections.removeValue(forKey: old.id)
                }
            }
        }
        for env in merged where connections[env.id] == nil {
            setConnection(makeConnectionState(for: env, workspace: nil), for: env.id, invalidatesThreads: false)
        }
        persistEnvironments()
    }

    private func reloadOpenThreadIfNeeded(for envId: String) async {
        guard activeEnvironmentId == envId,
              let threadId = openThreadId,
              threadDetails[threadId] != nil else { return }
        await openThread(threadId)
    }
}
