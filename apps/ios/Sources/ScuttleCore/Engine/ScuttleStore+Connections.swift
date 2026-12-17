import Foundation

extension ScuttleStore {
    @discardableResult
    func refreshWorkspace(for env: LinkedEnvironment) async -> Bool {
        let session = auth
        guard environments.contains(where: { $0.id == env.id }) else { return false }
        if var existing = connections[env.id] {
            existing.refreshing = true
            setConnection(existing, for: env.id, invalidatesThreads: false)
        }

        do {
            let (client, workspace) = try await loadWorkspace(for: env)
            guard session == auth, envClients[env.id] === client else { return false }
            var state = connections[env.id] ?? makeConnectionState(for: env, workspace: workspace)
            state.workspace = workspace
            state.lastError = nil
            state.refreshing = false
            updateWorkspaceCounts(&state)
            setConnection(state, for: env.id, invalidatesThreads: true, clearsLiveOverrides: true)

            persistEncoded(workspace, forKey: "workspace_\(env.id)")
            if env.id == activeEnvironmentId {
                for thread in workspace.threads.prefix(3) where threadDetails[thread.id]?.detail == nil {
                    Task {
                        try? await self.fetchAndApplyThreadDetail(
                            threadId: thread.id, envId: env.id, client: client, isPrefetch: true
                        )
                    }
                }
            }
            if !Task.isCancelled {
                scheduleReconnectRetryIfNeeded()
            }
            return true
        } catch {
            guard session == auth else { return false }
            if var existing = connections[env.id] {
                if !Task.isCancelled { existing.lastError = error.localizedDescription }
                existing.refreshing = false
                setConnection(existing, for: env.id, invalidatesThreads: false)
            }
            if !Task.isCancelled {
                scheduleReconnectRetryIfNeeded()
            }
            return false
        }
    }

    private func loadWorkspace(for env: LinkedEnvironment) async throws -> (EnvironmentClient, WorkspaceSnapshot) {
        let session = auth
        guard let client = await resolveClient(for: env) else { throw connectionError(for: env) }
        do {
            return (client, try await client.getWorkspace())
        } catch {
            guard !Task.isCancelled, session == auth, envClients[env.id] === client else { throw error }
            let direct = connections[env.id]?.transport.route == .direct
            envClients.removeValue(forKey: env.id)
            await wsManager?.disconnect(environmentId: env.id)
            guard direct, env.isCustomDirect != true, session == auth,
                  let relay = await resolveClient(for: env, relayOnly: true) else { throw error }
            return (relay, try await relay.getWorkspace())
        }
    }

    func connectionError(for env: LinkedEnvironment) -> APIError {
        let message: String
        if env.isCustomDirect != true && env.isOnline && env.relayConnected == false && env.reachability == nil {
            message = "\(env.name) is online without a relay. Update or restart Scuttle there."
        } else if !env.isOnline {
            message = "\(env.name) is offline."
        } else {
            message = "Could not reach \(env.name). Pull to retry."
        }
        return APIError(statusCode: 503, message: message)
    }

    func resolveClient(for env: LinkedEnvironment, relayOnly: Bool = false) async -> EnvironmentClient? {
        let session = auth
        if let cached = envClients[env.id] { return cached }
        let token: String? = if case .signedIn(_, let t, _) = auth { t } else { nil }
        let connectClient = token != nil ? makeConnectClient() : nil
        let telemetry = await racer.race(
            environment: env, connectClient: connectClient, sessionToken: token, preferRelayFallback: relayOnly)
        guard !Task.isCancelled, auth == session, environments.contains(where: { $0.id == env.id }) else { return nil }
        if let cached = envClients[env.id] { return cached }
        var state = connections[env.id] ?? makeConnectionState(for: env, workspace: nil)
        state.transport = telemetry
        setConnection(state, for: env.id, invalidatesThreads: false)

        guard let baseURL = telemetry.baseURL else { return nil }
        let envClient = EnvironmentClient(
            baseURL: baseURL,
            authToken: telemetry.route == .relay ? token : nil,
            transport: httpTransport
        )
        envClients[env.id] = envClient

        if let wsManager {
            await wsManager.ensureConnected(environmentId: env.id) {
                if telemetry.route == .direct {
                    return URL(string: "\(URLNormalization.webSocketOrigin(baseURL))/ws")
                }
                if telemetry.route == .relay, let connectClient, let token {
                    guard let ticket = try? await connectClient.createWsTicket(token: token, environmentId: env.id) else {
                        return nil
                    }
                    return URL(string: connectClient.relayWebSocketURL(environmentId: env.id, ticket: ticket.ticket))
                }
                return nil
            }
        }
        return envClient
    }

    func activeEnvironmentClient() async throws -> EnvironmentClient {
        guard let env = activeEnvironment else {
            throw APIError(statusCode: 0, message: "No active machine selected.")
        }
        guard let client = await resolveClient(for: env) else {
            throw connectionError(for: env)
        }
        return client
    }
}
