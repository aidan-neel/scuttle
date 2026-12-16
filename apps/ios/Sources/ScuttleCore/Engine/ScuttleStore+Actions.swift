import Foundation

extension ScuttleStore {
    public func refreshEnvironments(background: Bool = false) async {
        guard case .signedIn(_, let token, _) = auth else { return }
        if background && environmentsLoading { return }
        refreshGeneration &+= 1
        let generation = refreshGeneration
        if !background { environmentsLoading = true }
        defer {
            if generation == refreshGeneration {
                if !Task.isCancelled { hasCheckedEnvironments = true }
                environmentsLoading = false
            }
        }

        do {
            let fetched = try await makeConnectClient().listEnvironments(token: token)
            guard generation == refreshGeneration, !Task.isCancelled else { return }
            environmentsError = nil
            let custom = environments.filter { $0.isCustomDirect == true }
            let merged = fetched + custom
            let previous = environments
            environments = merged
            for old in previous {
                let current = merged.first { $0.id == old.id }
                if current == nil || current?.reachability != old.reachability || current?.isOnline != old.isOnline {
                    envClients.removeValue(forKey: old.id)
                    await wsManager?.disconnect(environmentId: old.id)
                    guard generation == refreshGeneration else { return }
                    if current == nil { connections.removeValue(forKey: old.id) }
                }
            }

            if activeEnvironmentId == nil || !merged.contains(where: { $0.id == activeEnvironmentId }) {
                activeEnvironmentId = merged.first { $0.relayConnected == true || $0.reachability != nil }?.id
                    ?? merged.first(where: \.isOnline)?.id ?? merged.first?.id
            }
            for env in merged where connections[env.id] == nil {
                setConnection(makeConnectionState(for: env, workspace: nil), for: env.id, invalidatesThreads: false)
            }
            persistEnvironments()

            let targets = merged.filter { env in
                let state = connections[env.id]
                if background, state?.transport.wsConnected == true, state?.lastError == nil,
                   state?.workspace != nil, envClients[env.id] != nil { return false }
                return env.isOnline || env.id == activeEnvironmentId || env.reachability != nil
            }
            await withTaskGroup(of: Void.self) { group in
                for env in targets {
                    group.addTask { await self.refreshWorkspace(for: env) }
                }
                group.addTask {
                    if let synced = try? await self.makeConnectClient().listCloudProjects(token: token) {
                        await MainActor.run {
                            if generation == self.refreshGeneration { self.cloudProjects = synced }
                        }
                    }
                }
            }
        } catch {
            guard generation == refreshGeneration, !Task.isCancelled else { return }
            environmentsError = error.localizedDescription
        }
    }

    public func switchActiveEnvironment(_ environmentId: String) {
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

    public func selectEnvironment(_ environmentId: String) async {
        switchActiveEnvironment(environmentId)
    }

    public func approvePairing(code: String, name: String? = nil) async throws -> LinkedEnvironment {
        guard case .signedIn(_, let token, _) = auth else {
            throw APIError(statusCode: 401, message: "Sign in to Scuttle Connect first.")
        }
        let paired = try await makeConnectClient().approvePairing(token: token, code: code, name: name)
        environments.removeAll { $0.id == paired.id }
        environments.append(paired)
        setConnection(makeConnectionState(for: paired, workspace: nil), for: paired.id, invalidatesThreads: false)
        switchActiveEnvironment(paired.id)
        persistEnvironments()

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

    public func refreshAccountAndWorkspaces() async {
        if case .signedIn = auth {
            await withTaskGroup(of: Void.self) { group in
                group.addTask { await self.refreshEnvironments() }
                group.addTask { await self.pullSyncedSettings() }
            }
            return
        }
        await refreshActiveWorkspace()
    }

    public func openThread(_ threadId: String) async {
        let clock = ContinuousClock()
        let started = clock.now
        let envId = activeEnvironmentId
        openThreadId = threadId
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
            try await fetchAndApplyThreadDetail(
                threadId: threadId, envId: envId, client: client, isPrefetch: false
            )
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
        runtimeMode: String? = "full-access",
        interactionMode: String? = nil,
        environmentId: String? = nil,
        photos: [PhotoUpload] = []
    ) async throws -> ThreadDetail {
        let envId = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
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
                interactionMode: interactionMode,
                attachments: try await client.uploadPhotos(photos)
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

    public func renameThread(threadId: String, title: String, environmentId: String? = nil) async throws -> ThreadItem {
        let envId = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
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
        interactionMode: String? = nil,
        photos: [PhotoUpload] = [],
        existingAttachments: [ThreadAttachment]? = nil
    ) async throws -> SendTurnOutcome {
        let clock = ContinuousClock()
        let started = clock.now
        let envId = activeEnvironmentId
        let optimisticId = "optimistic-\(UUID())"
        if mode == "auto", let thread = threadDetails[threadId]?.detail?.thread {
            let optimistic = ThreadTurn(
                id: optimisticId, threadId: threadId, userMessage: prompt, attachments: existingAttachments, status: "running",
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
                interactionMode: interactionMode,
                attachments: photos.isEmpty ? existingAttachments : try await client.uploadPhotos(photos)
            )
        )
        let startedTurnId: String? = if case .started(let turn) = outcome { turn.id } else { nil }
        if envId == activeEnvironmentId {
            clearPendingApprovals(threadId: threadId, environmentId: envId, keepingTurnId: startedTurnId)
        }
        if envId == activeEnvironmentId, case .started(let turn) = outcome,
            threadDetails[threadId]?.detail?.turns.contains(where: { $0.id == turn.id }) == false {
            applyEventToThreadDetail(event: .turnUpserted(turn))
        }

        if envId == activeEnvironmentId, case .queued = outcome {
            await openThread(threadId)
        }
        return outcome
    }

    private func clearPendingApprovals(threadId: String, environmentId: String?, keepingTurnId: String? = nil) {
        guard var state = threadDetails[threadId], var detail = state.detail else { return }
        var changed = false
        for index in detail.turns.indices {
            var turn = detail.turns[index]
            guard turn.id != keepingTurnId, turn.approvals.contains(where: \.isPending) else { continue }
            for approval in turn.approvals where approval.isPending {
                approvalRevisions[approval.id, default: 0] += 1
            }
            turn.approvals = turn.approvals.map { $0.isPending ? $0.withStatus("resolved") : $0 }
            detail.turns[index] = turn
            changed = true
        }
        guard changed else { return }
        ThreadDetailMerger.reconcileStatus(&detail)
        threadDetailRevisions[threadId, default: 0] += 1
        state.detail = detail
        threadDetails[threadId] = state
        if let environmentId {
            applyEventToWorkspace(envId: environmentId, event: .threadUpserted(detail.thread))
        }
    }

    public func deleteThread(id: String, environmentId: String?) async throws {
        let owner = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(owner)
        try await client.deleteThread(threadId: id)

        guard let owner else { return }
        applyEventToWorkspace(envId: owner, event: .threadDeleted(id))
        if activeEnvironmentId == owner { threadDetails[id] = nil }
    }

    public func cancelQueuedTurn(_ item: QueuedTurn) async throws {
        let env = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        try await client.cancelQueuedTurn(threadId: item.threadId, id: item.id)

        guard env == activeEnvironmentId, let queue = threadDetails[item.threadId]?.detail?.queuedTurns else { return }
        applyEventToThreadDetail(event: .queueUpdated(threadId: item.threadId, turns: queue.filter { $0.id != item.id }))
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
        await respondApproval(threadId: threadId, approvalId: approvalId, response: RespondApprovalPayload(optionId: optionId))
    }

    public func respondApproval(threadId: String, approvalId: String, response: RespondApprovalPayload) async {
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
                command: request.command, options: request.options, questions: request.questions, status: "resolved",
                selectedOptionId: response.optionId, createdAt: request.createdAt)
            optimistic = resolved
            applyApproval(resolved, environmentId: env, optimistic: true)
            threadDetails[threadId]?.error = nil
        }
        recordPerf("approval.respond", since: started, clock: clock)

        do {
            let client = try await activeEnvironmentClient()
            try await client.respondApproval(threadId: threadId, approvalId: approvalId, response: response)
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
        targetCwd: String? = nil,
        hostEnvironmentId: String? = nil
    ) async throws -> EnvironmentHandoff {
        let envId = hostEnvironmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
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
        applyMoveResult(envId: envId, thread: result.thread, handoff: result.handoff, agent: result.agent)
        return result.handoff
    }

    public func queueConversationMove(
        threadId: String,
        targetEnvironmentId: String?,
        hostEnvironmentId: String? = nil
    ) async throws -> QueueEnvironmentMoveResponse {
        let envId = hostEnvironmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
        let result = try await client.queueThreadMove(
            threadId: threadId,
            targetEnvironmentId: targetEnvironmentId
        )
        applyMoveResult(envId: envId, thread: result.thread, handoff: result.handoff)
        return result
    }

    private func applyMoveResult(
        envId: String?, thread: ThreadItem, handoff: EnvironmentHandoff?, agent: AgentItem? = nil
    ) {
        if let envId {
            applyEventToWorkspace(envId: envId, event: .threadUpserted(thread))
            if let agent {
                applyEventToWorkspace(envId: envId, event: .agentUpserted(agent))
            }
        }

        guard activeEnvironmentId == envId else { return }
        applyEventToThreadDetail(event: .threadUpserted(thread))
        if let handoff {
            applyEventToThreadDetail(event: .environmentHandoff(handoff))
        }
    }
}
