import Foundation

extension ScuttleStore {
    func resetThreadRevisions() {
        threadDetailRevisions.removeAll()
        approvalRevisions.removeAll()
    }

    public func refreshEnvironments() async {
        guard case .signedIn(_, let token, _) = auth else { return }
        environmentsLoading = true
        environmentsError = nil
        do {
            let fetched = try await makeConnectClient().listEnvironments(token: token)
            let custom = environments.filter { $0.isCustomDirect == true }
            let merged = fetched + custom
            environments = merged
            environmentsLoading = false

            if activeEnvironmentId == nil || !merged.contains(where: { $0.id == activeEnvironmentId }) {
                activeEnvironmentId = merged.first(where: \.isOnline)?.id ?? merged.first?.id
            }
            for env in merged where connections[env.id] == nil {
                setConnection(makeConnectionState(for: env, workspace: nil), for: env.id, invalidatesThreads: false)
            }
            persistEnvironments()

            if let active = activeEnvironment {
                await refreshWorkspace(for: active)
                for extra in merged where extra.id != active.id && extra.isOnline {
                    Task { await self.refreshWorkspace(for: extra) }
                }
            }
        } catch {
            environmentsLoading = false
            environmentsError = error.localizedDescription
        }
    }

    public func selectEnvironment(_ environmentId: String) async {
        let clock = ContinuousClock()
        let started = clock.now
        guard let env = environments.first(where: { $0.id == environmentId }) else { return }

        let hadMemoryCache = connections[environmentId]?.workspace != nil
        perfTracker.recordCacheAccess(hit: hadMemoryCache)
        if !hadMemoryCache,
           let wsData = cache.readData(forKey: "workspace_\(environmentId)"),
           let cachedWs = try? decoder.decode(WorkspaceSnapshot.self, from: wsData) {
            perfTracker.recordCacheAccess(hit: true)
            var state = connections[environmentId] ?? makeConnectionState(for: env, workspace: cachedWs)
            state.workspace = cachedWs
            updateWorkspaceCounts(&state)
            setConnection(state, for: environmentId, invalidatesThreads: true, clearsLiveOverrides: true)
        }

        activeEnvironmentId = environmentId
        cachedThreadIndex = nil
        persistRawData(Data(environmentId.utf8), forKey: "active_env_id")
        recordPerf("env.switch", since: started, clock: clock)

        Task { await self.refreshWorkspace(for: env) }
    }

    public func approvePairing(code: String, name: String? = nil) async throws -> LinkedEnvironment {
        guard case .signedIn(_, let token, _) = auth else {
            throw APIError(statusCode: 401, message: "Sign in to Scuttle Connect first.")
        }
        let paired = try await makeConnectClient().approvePairing(token: token, code: code, name: name)
        environments.removeAll { $0.id == paired.id }
        environments.append(paired)
        setConnection(makeConnectionState(for: paired, workspace: nil), for: paired.id, invalidatesThreads: false)
        persistEnvironments()
        Task { await self.refreshWorkspace(for: paired) }
        return paired
    }

    public func requestEnvironmentUpdate(_ environmentId: String) async {
        guard case .signedIn(_, let token, _) = auth else { return }
        try? await makeConnectClient().requestEnvironmentUpdate(token: token, environmentId: environmentId)
        await refreshEnvironments()
    }

    public func removeEnvironment(_ environmentId: String) async {
        let target = environments.first { $0.id == environmentId }
        if target?.isCustomDirect != true, case .signedIn(_, let token, _) = auth {
            try? await makeConnectClient().removeEnvironment(token: token, environmentId: environmentId)
        }
        await wsManager?.disconnect(environmentId: environmentId)
        envClients.removeValue(forKey: environmentId)
        environments.removeAll { $0.id == environmentId }
        liveOverrides.removeValue(forKey: environmentId)
        connections.removeValue(forKey: environmentId)
        if activeEnvironmentId == environmentId {
            activeEnvironmentId = environments.first?.id
        }
        persistEnvironments()
    }

    public func refreshActiveWorkspace() async {
        guard let active = activeEnvironment else { return }
        await refreshWorkspace(for: active)
    }

    public func openThread(_ threadId: String) async {
        let clock = ContinuousClock()
        let started = clock.now
        let envId = activeEnvironmentId
        let hadMemory = threadDetails[threadId]?.detail != nil
        perfTracker.recordCacheAccess(hit: hadMemory)

        if !hadMemory, let envId,
           let data = cache.readData(forKey: "thread_\(envId)_\(threadId)"),
           let cached = try? decoder.decode(ThreadDetail.self, from: data) {
            threadDetails[threadId] = ThreadDetailState(detail: cached, loading: false, error: nil, streaming: nil)
        } else if threadDetails[threadId] == nil {
            threadDetails[threadId] = ThreadDetailState(detail: nil, loading: true, error: nil, streaming: nil)
        }

        recordPerf("thread.switch", since: started, clock: clock)

        do {
            let client = try await activeEnvironmentClient()
            var startRevision = threadDetailRevisions[threadId] ?? 0
            var fresh = try await client.getThreadDetail(threadId: threadId)
            guard activeEnvironmentId == envId else { return }

            for _ in 0..<2 where (threadDetailRevisions[threadId] ?? 0) != startRevision
                && threadDetails[threadId]?.detail == nil
            {
                startRevision = threadDetailRevisions[threadId] ?? 0
                fresh = try await client.getThreadDetail(threadId: threadId)
                guard activeEnvironmentId == envId else { return }
            }

            if (threadDetailRevisions[threadId] ?? 0) != startRevision, let current = threadDetails[threadId]?.detail {
                fresh = ThreadDetailMerger.merge(fetched: fresh, current: current)
            }

            var streaming = threadDetails[threadId]?.streaming
            if let current = streaming {
                let matching = fresh.turns.first { $0.id == current.turnId }
                let finished = matching.map { $0.status != "running" } ?? false
                let inactive = !fresh.thread.status.isRunning && !fresh.thread.status.isNeedsInput
                if finished || (inactive && !fresh.turns.contains { $0.status == "running" }) {
                    streaming = nil
                }
            }

            threadDetails[threadId] = ThreadDetailState(detail: fresh, loading: false, error: nil, streaming: streaming)
            if let envId, !fresh.turns.contains(where: { $0.id.hasPrefix("optimistic-") }) {
                persistEncoded(fresh, forKey: "thread_\(envId)_\(threadId)")
            }
        } catch {
            guard activeEnvironmentId == envId else { return }
            var existing = threadDetails[threadId] ?? ThreadDetailState(detail: nil, loading: false, error: nil, streaming: nil)
            existing.loading = false
            existing.error = error.localizedDescription
            threadDetails[threadId] = existing
        }
    }

    public func createThread(
        projectId: String,
        prompt: String,
        title: String? = nil,
        runtime: String = "local",
        branch: String = "main",
        model: ModelSelection,
        runtimeMode: String? = nil,
        interactionMode: String? = nil
    ) async throws -> ThreadDetail {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let resolvedBranch = branch.trimmingCharacters(in: .whitespacesAndNewlines)
        let detail = try await client.createThread(
            CreateThreadPayload(
                projectId: projectId,
                prompt: prompt,
                title: title,
                runtime: runtime,
                branch: resolvedBranch.isEmpty ? "main" : resolvedBranch,
                modelSelection: model,
                runtimeMode: runtimeMode,
                interactionMode: interactionMode
            )
        )
        if let envId {
            applyEventToWorkspace(envId: envId, event: .threadUpserted(detail.thread))
        }
        if activeEnvironmentId == envId {
            threadDetails[detail.thread.id] = ThreadDetailState(detail: detail, loading: false, error: nil, streaming: nil)
        }
        return detail
    }

    public func renameThread(threadId: String, title: String) async throws -> ThreadItem {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let updated = try await client.renameThread(threadId: threadId, title: title)
        if let envId {
            applyEventToWorkspace(envId: envId, event: .threadUpserted(updated))
        }
        if activeEnvironmentId == envId {
            applyEventToThreadDetail(event: .threadUpserted(updated))
        }
        return updated
    }

    @discardableResult
    public func sendTurn(
        threadId: String,
        prompt: String,
        mode: String? = "auto",
        modelSelection: ModelSelection? = nil,
        runtimeMode: String? = nil,
        interactionMode: String? = nil
    ) async throws -> SendTurnOutcome {
        let clock = ContinuousClock()
        let started = clock.now
        let envId = activeEnvironmentId
        let optimisticId = "optimistic-\(UUID())"
        if mode != "queue", let thread = threadDetails[threadId]?.detail?.thread {
            let optimistic = ThreadTurn(
                id: optimisticId, threadId: threadId, userMessage: prompt, status: "running",
                startedAt: Formatting.iso8601String(from: Date()),
                modelSelection: modelSelection ?? thread.modelSelection)
            threadDetailRevisions[threadId, default: 0] += 1
            threadDetails[threadId]?.detail?.turns.append(optimistic)
        }
        defer {
            if envId == activeEnvironmentId,
                let index = threadDetails[threadId]?.detail?.turns.firstIndex(where: { $0.id == optimisticId }) {
                threadDetailRevisions[threadId, default: 0] += 1
                threadDetails[threadId]?.detail?.turns.remove(at: index)
            }
        }
        recordPerf("turn.sendOptimistic", since: started, clock: clock)

        let client = try await activeEnvironmentClient()
        let outcome = try await client.sendTurn(
            threadId: threadId,
            payload: SendTurnPayload(
                prompt: prompt,
                mode: mode,
                modelSelection: modelSelection,
                runtimeMode: runtimeMode,
                interactionMode: interactionMode
            )
        )
        if envId == activeEnvironmentId, case .started(let turn) = outcome,
            threadDetails[threadId]?.detail?.turns.contains(where: { $0.id == turn.id }) == false {
            applyEventToThreadDetail(event: .turnUpserted(turn))
        }

        return outcome
    }

    public func interruptTurn(threadId: String) async {
        guard let client = try? await activeEnvironmentClient() else { return }
        try? await client.interruptTurn(threadId: threadId)
    }

    func applyApproval(_ approval: PendingApproval, environmentId env: String?, optimistic: Bool = false) {
        let id = approval.threadId
        var detail = threadDetails[id]?.detail
        let index = detail?.turns.lastIndex { $0.id == approval.turnId }
        if let index, var loaded = detail {
            upsert(&loaded.turns[index].approvals, approval)
            detail = loaded
        }
        let workspaceThread = env.flatMap { connections[$0]?.workspace?.threads.first { $0.id == id } }
        guard var thread = workspaceThread ?? detail?.thread else { return }

        if approval.isPending {
            thread.status = .needsInput(approvalId: approval.id)
        } else if optimistic || thread.status == .needsInput(approvalId: approval.id) {
            if let pending = detail?.turns.lazy.flatMap(\.approvals).first(where: \.isPending) {
                thread.status = .needsInput(approvalId: pending.id)
            } else if let last = detail?.turns.last, optimistic || last.status == "running" {
                thread.status = .running(startedAt: last.startedAt, phase: "working")
            } else {
                thread.status = .idle
            }
        }

        if detail != nil { threadDetailRevisions[id, default: 0] += 1 }
        detail?.thread.status = thread.status
        threadDetails[id]?.detail = detail
        if let env, workspaceThread != nil {
            applyEventToWorkspace(envId: env, event: .threadUpserted(thread))
        }
    }

    public func respondApproval(threadId: String, approvalId: String, optionId: String) async {
        let clock = ContinuousClock()
        let started = clock.now
        let env = activeEnvironmentId
        let expectedRevision = approvalRevisions[approvalId] ?? 0
        let request = threadDetails[threadId]?.detail?.turns.lazy.flatMap(\.approvals)
            .first { $0.id == approvalId && $0.isPending }
        var optimistic: PendingApproval?
        if let request {
            let resolved = PendingApproval(
                id: request.id, threadId: threadId, turnId: request.turnId,
                kind: request.kind, title: request.title, description: request.description,
                command: request.command, options: request.options, status: "resolved",
                selectedOptionId: optionId, createdAt: request.createdAt)
            optimistic = resolved
            applyApproval(resolved, environmentId: env, optimistic: true)
            threadDetails[threadId]?.error = nil
        }
        recordPerf("approval.respond", since: started, clock: clock)

        do {
            let client = try await activeEnvironmentClient()
            try await client.respondApproval(threadId: threadId, approvalId: approvalId, optionId: optionId)
        } catch {
            guard activeEnvironmentId == env, (approvalRevisions[approvalId] ?? 0) == expectedRevision else { return }
            threadDetails[threadId]?.error = error.localizedDescription
            if let request, let optimistic,
                let turn = threadDetails[threadId]?.detail?.turns.last(where: { $0.id == request.turnId }),
                let latest = turn.approvals.first(where: { $0.id == approvalId }),
                latest == optimistic || latest.isPending {
                applyApproval(latest.isPending ? latest : request, environmentId: env)
            }
        }
    }

    public func triggerAgentCheckIn(_ agentId: String) async {
        guard let client = try? await activeEnvironmentClient() else { return }
        try? await client.triggerAgentCheckIn(agentId: agentId)
    }

    public func moveConversation(
        threadId: String,
        agentId: String?,
        targetEnvironmentId: String?,
        targetCwd: String? = nil
    ) async throws -> EnvironmentHandoff {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let result: MoveThreadEnvironmentResponse
        if let agentId {
            result = try await client.moveAgent(
                agentId: agentId,
                targetEnvironmentId: targetEnvironmentId,
                targetCwd: targetCwd
            )
        } else {
            result = try await client.moveThread(
                threadId: threadId,
                targetEnvironmentId: targetEnvironmentId,
                targetCwd: targetCwd
            )
        }
        applyMoveResult(envId: envId, thread: result.thread, handoff: result.handoff)
        return result.handoff
    }

    public func queueConversationMove(
        threadId: String,
        targetEnvironmentId: String?
    ) async throws -> QueueEnvironmentMoveResponse {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let result = try await client.queueThreadMove(
            threadId: threadId,
            targetEnvironmentId: targetEnvironmentId
        )
        applyMoveResult(envId: envId, thread: result.thread, handoff: result.handoff)
        return result
    }

    private func applyMoveResult(envId: String?, thread: ThreadItem, handoff: EnvironmentHandoff?) {
        if let envId {
            applyEventToWorkspace(envId: envId, event: .threadUpserted(thread))
        }
        guard activeEnvironmentId == envId else { return }
        applyEventToThreadDetail(event: .threadUpserted(thread))
        if let handoff {
            applyEventToThreadDetail(event: .environmentHandoff(handoff))
        }
    }

    func refreshWorkspace(for env: LinkedEnvironment) async {
        if var existing = connections[env.id] {
            existing.refreshing = true
            setConnection(existing, for: env.id, invalidatesThreads: false)
        }

        let client = await resolveClient(for: env)
        guard let client else {
            if var existing = connections[env.id] {
                existing.lastError = "Could not reach \(env.name)."
                existing.refreshing = false
                setConnection(existing, for: env.id, invalidatesThreads: false)
            }
            return
        }

        do {
            let workspace = try await client.getWorkspace()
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
                        if let detail = try? await client.getThreadDetail(threadId: thread.id),
                           self.threadDetails[thread.id]?.detail == nil {
                            self.threadDetails[thread.id] = ThreadDetailState(
                                detail: detail, loading: false, error: nil, streaming: nil
                            )
                            self.persistEncoded(detail, forKey: "thread_\(env.id)_\(thread.id)")
                        }
                    }
                }
            }
        } catch {
            if var existing = connections[env.id] {
                existing.lastError = error.localizedDescription
                existing.refreshing = false
                setConnection(existing, for: env.id, invalidatesThreads: false)
            }
        }
    }

    func resolveClient(for env: LinkedEnvironment) async -> EnvironmentClient? {
        if let cached = envClients[env.id] { return cached }
        let token: String? = if case .signedIn(_, let t, _) = auth { t } else { nil }
        let connectClient = token != nil ? makeConnectClient() : nil
        let telemetry = await racer.race(environment: env, connectClient: connectClient, sessionToken: token)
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
            throw APIError(statusCode: 503, message: "Could not reach \(env.name).")
        }
        return client
    }
}
