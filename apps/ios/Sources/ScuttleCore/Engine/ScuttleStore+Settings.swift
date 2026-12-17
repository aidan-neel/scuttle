import Foundation

extension ScuttleStore {
    public func environmentClient(environmentId: String? = nil) async throws -> EnvironmentClient {
        try await clientForEnvironment(environmentId)
    }

    public func ensureScratchProject(in environmentId: String? = nil) async throws -> Project {
        let envId = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
        let project = try await client.ensureScratchProject()
        if let envId {
            applyWorkspaceMutation(envId: envId) { ws in
                var projects = ws.projects
                if !projects.contains(where: { $0.id == project.id }) {
                    projects.append(project)
                }
                return WorkspaceSnapshot(
                    projects: projects, threads: ws.threads, providers: ws.providers,
                    agents: ws.agents, issues: ws.issues, skills: ws.skills,
                    skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
            }
        }
        return project
    }

    public func createAgent(
        name: String,
        purpose: String? = nil,
        instructionsMd: String? = nil,
        avatar: BotAvatar? = nil,
        projectId: String? = nil,
        modelSelection: ModelSelection? = nil,
        useGlobalContext: Bool? = nil,
        startOnboarding: Bool = false,
        environmentId: String? = nil
    ) async throws -> AgentItem {
        let targetEnvId = environmentId ?? activeEnvironmentId
        let resolvedProjectId: String
        if let projectId {
            resolvedProjectId = projectId
        } else {
            resolvedProjectId = try await ensureScratchProject(in: targetEnvId).id
        }
        let client = try await clientForEnvironment(targetEnvId)
        let session = auth
        let created = try await client.createAgent(CreateAgentPayload(
            projectId: resolvedProjectId,
            name: name,
            avatar: avatar,
            purpose: purpose,
            modelSelection: modelSelection,
            instructionsMd: instructionsMd,
            useGlobalContext: useGlobalContext,
            startOnboarding: startOnboarding
        ))
        guard session == auth else { return created }
        if let env = environments.first(where: { $0.id == targetEnvId }) {
            applyEventToWorkspace(envId: env.id, event: .agentUpserted(created))
            await refreshWorkspace(for: env)
        } else {
            await refreshActiveWorkspace()
        }
        return created
    }

    public func updateAgent(
        id: String,
        name: String? = nil,
        avatar: BotAvatar? = nil,
        pinned: Bool? = nil,
        useGlobalContext: Bool? = nil,
        environmentId: String?
    ) async throws {
        let owner = environmentId ?? activeEnvironmentId
        let session = auth
        let client = try await clientForEnvironment(owner)
        let updated = try await client.updateAgent(
            id: id, name: name, avatar: avatar, pinned: pinned, useGlobalContext: useGlobalContext)

        guard session == auth, let owner else { return }
        applyEventToWorkspace(envId: owner, event: .agentUpserted(updated))
    }

    public func deleteAgent(_ bot: AgentItem, environmentId: String?) async throws {
        let owner = environmentId ?? activeEnvironmentId
        let session = auth
        let client = try await clientForEnvironment(owner)
        try await client.deleteAgent(id: bot.id)

        guard session == auth, let owner else { return }
        applyEventToWorkspace(envId: owner, event: .agentDeleted(bot.id))

        if let threadId = bot.threadId {
            applyEventToWorkspace(envId: owner, event: .threadDeleted(threadId))
            if activeEnvironmentId == owner { threadDetails[threadId] = nil }
        }
    }

    func clientForEnvironment(_ envId: String?) async throws -> EnvironmentClient {
        guard let envId else { return try await activeEnvironmentClient() }

        guard let env = environments.first(where: { $0.id == envId }) else {
            throw APIError(statusCode: 404, message: "This environment is no longer linked. Select another environment.")
        }
        guard let client = await resolveClient(for: env) else {
            throw connectionError(for: env)
        }
        return client
    }

    public func createProject(name: String, path: String) async throws -> Project {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let project = try await client.createProject(name: name, path: path)
        if let envId {
            applyWorkspaceMutation(envId: envId) { ws in
                var projects = ws.projects
                if !projects.contains(where: { $0.id == project.id }) { projects.append(project) }
                return WorkspaceSnapshot(
                    projects: projects, threads: ws.threads, providers: ws.providers,
                    agents: ws.agents, issues: ws.issues, skills: ws.skills,
                    skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
            }
        }
        return project
    }

    public func deleteProject(id: String) async throws {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        try await client.deleteProject(id: id)
        if let envId {
            applyWorkspaceMutation(envId: envId) { ws in
                WorkspaceSnapshot(
                    projects: ws.projects.filter { $0.id != id },
                    threads: ws.threads.filter { $0.projectId != id },
                    providers: ws.providers, agents: ws.agents, issues: ws.issues,
                    skills: ws.skills, skillSettings: ws.skillSettings,
                    modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
            }
        }
    }

    public func refreshProviders(environmentId: String? = nil) async throws -> [ProviderSnapshot] {
        let envId = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
        let list = try await client.refreshProviders()
        if let envId { replaceProviders(list, envId: envId) }
        return list
    }

    public func updateProvider(
        id: String, patch: ProviderConfigPatch, environmentId: String? = nil
    ) async throws -> ProviderSnapshot {
        let envId = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
        let updated = try await client.updateProvider(id: id, patch: patch)
        if let envId { upsertProvider(updated, envId: envId) }
        return updated
    }

    public func createProvider(
        _ payload: CreateProviderInstancePayload, environmentId: String? = nil
    ) async throws -> ProviderSnapshot {
        let envId = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
        let created = try await client.createProvider(payload)
        if let envId { upsertProvider(created, envId: envId) }
        return created
    }

    public func deleteProvider(id: String, environmentId: String? = nil) async throws {
        let envId = environmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
        try await client.deleteProvider(id: id)
        if let envId {
            applyWorkspaceMutation(envId: envId) { ws in
                WorkspaceSnapshot(
                    projects: ws.projects, threads: ws.threads,
                    providers: ws.providers.filter { $0.id != id },
                    agents: ws.agents, issues: ws.issues, skills: ws.skills,
                    skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
            }
        }
    }

    public func setModelStackEnabled(_ enabled: Bool) async throws -> ScopedModelTierConfigs {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let tiers = try await client.setModelStackEnabled(enabled)
        if let envId { replaceModelTiers(tiers, envId: envId) }
        return tiers
    }

    public func updateGlobalModelTiers(_ config: ModelTierConfig) async throws -> ScopedModelTierConfigs {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let tiers = try await client.updateGlobalModelTiers(config)
        if let envId { replaceModelTiers(tiers, envId: envId) }
        return tiers
    }

    func relayModelStackSync(from sourceEnvId: String) async {
        let peers = environments.filter { $0.id != sourceEnvId && $0.isOnline }
        guard !peers.isEmpty else { return }
        guard let sourceClient = try? await environmentClient(environmentId: sourceEnvId),
              let snapshot = try? await sourceClient.getModelStackSync(),
              let updatedAt = snapshot.updatedAt
        else { return }
        if let last = lastRelayedModelStackUpdatedAt, updatedAt <= last { return }
        lastRelayedModelStackUpdatedAt = updatedAt

        for peer in peers {
            if let peerClient = try? await environmentClient(environmentId: peer.id) {
                try? await peerClient.putModelStackSync(snapshot)
            }
        }
    }

    public func updateSkillSettings(enabled: Bool) async throws -> SkillSettings {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let settings = try await client.updateSkillSettings(enabled: enabled)
        if let envId {
            applyWorkspaceMutation(envId: envId) { ws in
                WorkspaceSnapshot(
                    projects: ws.projects, threads: ws.threads, providers: ws.providers,
                    agents: ws.agents, issues: ws.issues, skills: ws.skills,
                    skillSettings: settings, modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
            }
        }
        return settings
    }

    public func rescanSkills() async throws -> [ScuttleSkill] {
        let envId = activeEnvironmentId
        let client = try await activeEnvironmentClient()
        let skills = try await client.rescanSkills()
        if let envId {
            applyWorkspaceMutation(envId: envId) { ws in
                WorkspaceSnapshot(
                    projects: ws.projects, threads: ws.threads, providers: ws.providers,
                    agents: ws.agents, issues: ws.issues, skills: skills,
                    skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
            }
        }
        return skills
    }

    private func replaceProviders(_ providers: [ProviderSnapshot], envId: String) {
        applyWorkspaceMutation(envId: envId) { ws in
            WorkspaceSnapshot(
                projects: ws.projects, threads: ws.threads, providers: providers,
                agents: ws.agents, issues: ws.issues, skills: ws.skills,
                skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
        }
    }

    private func upsertProvider(_ provider: ProviderSnapshot, envId: String) {
        applyWorkspaceMutation(envId: envId) { ws in
            var providers = ws.providers
            upsert(&providers, provider)
            return WorkspaceSnapshot(
                projects: ws.projects, threads: ws.threads, providers: providers,
                agents: ws.agents, issues: ws.issues, skills: ws.skills,
                skillSettings: ws.skillSettings, modelTiers: ws.modelTiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
        }
    }

    private func replaceModelTiers(_ tiers: ScopedModelTierConfigs, envId: String) {
        applyWorkspaceMutation(envId: envId) { ws in
            WorkspaceSnapshot(
                projects: ws.projects, threads: ws.threads, providers: ws.providers,
                agents: ws.agents, issues: ws.issues, skills: ws.skills,
                skillSettings: ws.skillSettings, modelTiers: tiers, live: ws.live, delegations: ws.delegations, delegationQuestions: ws.delegationQuestions)
        }
    }

    private func applyWorkspaceMutation(envId: String, transform: (WorkspaceSnapshot) -> WorkspaceSnapshot) {
        guard var conn = connections[envId], let ws = conn.workspace else { return }
        let updated = transform(ws)
        conn.workspace = updated
        updateWorkspaceCounts(&conn)
        setConnection(conn, for: envId, invalidatesThreads: true)
        persistEncoded(updated, forKey: "workspace_\(envId)")
    }
}
