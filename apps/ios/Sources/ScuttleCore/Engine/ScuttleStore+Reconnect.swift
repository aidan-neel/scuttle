import Foundation

final class ReconnectState {
    var openThreadId: String?
    var pathMonitor: (any NetworkPathMonitoring)?
    var reconnectTask: Task<Void, Never>?
    var reconnectGeneration: UInt64 = 0
    var retryTask: Task<Void, Never>?
    var retryGeneration: UInt64 = 0
    var retryAttempt = 0
    var isForeground = true
    var retryDelays: [Duration] = [.seconds(1), .seconds(2), .seconds(4), .seconds(8), .seconds(15)]
}

private enum ReconnectRequest: Sendable {
    case all(clearCache: Bool)
    case environment(String)
    case retry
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
        stopReconnectRetry(resetBackoff: true)
        await runReconnect(.environment(envId))
    }

    public func reconnectAll(clearCache: Bool = true) async {
        guard auth.hasAccess else { return }
        stopReconnectRetry(resetBackoff: true)
        await runReconnect(.all(clearCache: clearCache))
    }

    public func handleBecameActive() async {
        reconnectState.isForeground = true
        guard auth.hasAccess else {
            stopReconnectRetry(resetBackoff: true)
            return
        }
        await reconnectAll(clearCache: true)
        if case .signedIn = auth {
            await pullSyncedSettings()
        }
    }

    public func handleEnteredBackground() async {
        reconnectState.isForeground = false
        stopReconnectRetry(resetBackoff: false)
        reconnectState.reconnectGeneration &+= 1
        reconnectState.reconnectTask?.cancel()
        reconnectState.reconnectTask = nil
        await wsManager?.suspendAll()
    }

    func handleNetworkPathChanged() async {
        guard reconnectState.isForeground, auth.hasAccess else { return }
        await reconnectAll(clearCache: true)
    }

    func resetReconnectState() {
        stopReconnectRetry(resetBackoff: true)
        reconnectState.reconnectGeneration &+= 1
        reconnectState.reconnectTask?.cancel()
        reconnectState.reconnectTask = nil
    }

    func resyncAfterSocketConnect(environmentId: String) async {
        if let inFlight = reconnectState.reconnectTask {
            await inFlight.value
        }
        guard reconnectState.isForeground, auth.hasAccess else { return }
        guard let env = environments.first(where: { $0.id == environmentId }) else { return }
        guard connections[environmentId]?.refreshing != true else { return }
        let ok = await refreshWorkspace(for: env)
        guard ok, !Task.isCancelled, reconnectState.isForeground else {
            scheduleReconnectRetryIfNeeded()
            return
        }
        await reloadOpenThreadIfNeeded(for: environmentId)
    }

    func scheduleReconnectRetryIfNeeded() {
        guard reconnectState.isForeground, auth.hasAccess else { return }
        guard needsReconnectRecovery() else {
            stopReconnectRetry(resetBackoff: true)
            return
        }
        guard reconnectState.retryTask == nil else { return }

        let delays = reconnectState.retryDelays
        let delay: Duration
        if delays.isEmpty {
            delay = .seconds(1)
        } else {
            delay = delays[min(reconnectState.retryAttempt, delays.count - 1)]
        }
        reconnectState.retryAttempt += 1
        let generation = reconnectState.retryGeneration &+ 1
        reconnectState.retryGeneration = generation
        reconnectState.retryTask = Task { @MainActor [weak self] in
            do {
                try await Task.sleep(for: delay)
            } catch {
                if let self, self.reconnectState.retryGeneration == generation {
                    self.reconnectState.retryTask = nil
                }
                return
            }
            guard let self, !Task.isCancelled, self.reconnectState.retryGeneration == generation else { return }
            self.reconnectState.retryTask = nil
            guard self.reconnectState.isForeground, self.auth.hasAccess else { return }
            await self.runReconnect(.retry)
        }
    }

    private func runReconnect(_ request: ReconnectRequest) async {
        if let existing = reconnectState.reconnectTask {
            await existing.value
            return
        }
        let generation = reconnectState.reconnectGeneration &+ 1
        reconnectState.reconnectGeneration = generation
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            switch request {
            case .all(let clearCache):
                await self.performReconnectAll(clearCache: clearCache)
            case .environment(let envId):
                await self.performReconnectEnvironment(envId)
            case .retry:
                await self.performReconnectRetry()
            }
            if self.reconnectState.reconnectGeneration == generation {
                self.reconnectState.reconnectTask = nil
            }
        }
        reconnectState.reconnectTask = task
        await task.value
    }

    private func performReconnectAll(clearCache: Bool) async {
        guard auth.hasAccess else {
            stopReconnectRetry(resetBackoff: true)
            return
        }
        let session = auth
        if clearCache {
            await racer.clearNegativeCache()
        }
        envClients.removeAll()
        for envId in Array(connections.keys) {
            clearConnectionError(for: envId)
        }
        await wsManager?.reconnectAll()
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }

        if case .signedIn = auth {
            await refreshEnvironments()
            guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
            let missing = environments.filter { shouldAttemptConnection($0) && envClients[$0.id] == nil }
            for env in missing {
                guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
                await recoverEnvironment(env)
            }
        } else {
            for env in reconnectTargets() {
                guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
                await recoverEnvironment(env)
            }
        }
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
        if let active = activeEnvironmentId {
            await reloadOpenThreadIfNeeded(for: active)
        }
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
        finishReconnectPass()
    }

    private func performReconnectEnvironment(_ envId: String) async {
        guard auth.hasAccess else {
            stopReconnectRetry(resetBackoff: true)
            return
        }
        let session = auth
        await racer.clearNegativeCache()
        envClients.removeValue(forKey: envId)
        clearConnectionError(for: envId)
        await wsManager?.reconnect(environmentId: envId)
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }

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

        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
        guard let env = environments.first(where: { $0.id == envId }) else {
            finishReconnectPass()
            return
        }
        if connections[envId] == nil {
            setConnection(makeConnectionState(for: env, workspace: nil), for: envId, invalidatesThreads: false)
        }
        await recoverEnvironment(env)
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
        await reloadOpenThreadIfNeeded(for: envId)
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
        finishReconnectPass()
    }

    private func performReconnectRetry() async {
        guard reconnectState.isForeground, auth.hasAccess else { return }
        let session = auth
        await racer.clearNegativeCache()
        guard session == auth, !Task.isCancelled else { return }

        if case .signedIn = auth {
            if environmentsError != nil || environments.isEmpty {
                await refreshEnvironments()
                guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
            }
        }

        for env in reconnectTargets() where environmentNeedsRecovery(env) {
            guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
            if connections[env.id] == nil {
                setConnection(makeConnectionState(for: env, workspace: nil), for: env.id, invalidatesThreads: false)
            }
            await recoverEnvironment(env)
        }
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
        if let active = activeEnvironmentId {
            await reloadOpenThreadIfNeeded(for: active)
        }
        guard session == auth, !Task.isCancelled, reconnectState.isForeground else { return }
        finishReconnectPass()
    }

    @discardableResult
    private func recoverEnvironment(_ env: LinkedEnvironment) async -> Bool {
        let session = auth
        if connections[env.id] == nil {
            setConnection(makeConnectionState(for: env, workspace: nil), for: env.id, invalidatesThreads: false)
        }
        let client: EnvironmentClient?
        if let cached = envClients[env.id] {
            client = cached
        } else {
            client = await resolveClient(for: env)
        }
        guard session == auth, !Task.isCancelled else { return false }
        guard client != nil else {
            markEnvironmentFailure(env)
            return false
        }
        let ok = await refreshWorkspace(for: env)
        guard session == auth, !Task.isCancelled else { return false }
        return ok
    }

    private func markEnvironmentFailure(_ env: LinkedEnvironment) {
        var state = connections[env.id] ?? makeConnectionState(for: env, workspace: nil)
        state.lastError = connectionError(for: env).message
        state.refreshing = false
        setConnection(state, for: env.id, invalidatesThreads: false)
    }

    private func finishReconnectPass() {
        guard reconnectState.isForeground, auth.hasAccess else {
            stopReconnectRetry(resetBackoff: false)
            return
        }
        if needsReconnectRecovery() {
            scheduleReconnectRetryIfNeeded()
        } else {
            stopReconnectRetry(resetBackoff: true)
        }
    }

    private func stopReconnectRetry(resetBackoff: Bool) {
        reconnectState.retryGeneration &+= 1
        reconnectState.retryTask?.cancel()
        reconnectState.retryTask = nil
        if resetBackoff {
            reconnectState.retryAttempt = 0
        }
    }

    private func needsReconnectRecovery() -> Bool {
        guard auth.hasAccess else { return false }
        if case .signedIn = auth {
            if environmentsError != nil { return true }
            if environments.isEmpty { return false }
            return reconnectTargets().contains { environmentNeedsRecovery($0) }
        }
        guard let active = activeEnvironment else { return false }
        return environmentNeedsRecovery(active)
    }

    private func environmentNeedsRecovery(_ env: LinkedEnvironment) -> Bool {
        if envClients[env.id] == nil { return true }
        guard let state = connections[env.id] else { return true }
        return state.workspace == nil || state.lastError != nil
    }

    private func reconnectTargets() -> [LinkedEnvironment] {
        if case .signedIn = auth {
            return environments.filter(shouldAttemptConnection)
        }
        return environments.filter { $0.id == activeEnvironmentId || connections[$0.id]?.workspace != nil }
    }

    private func shouldAttemptConnection(_ env: LinkedEnvironment) -> Bool {
        env.id == activeEnvironmentId || env.isOnline || env.reachability != nil || env.isCustomDirect == true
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
