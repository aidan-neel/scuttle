import Foundation

extension EnvironmentClient {
    public func listProviders() async throws -> [ProviderSnapshot] {
        try await request("/api/providers", method: "GET")
    }

    public func refreshProviders() async throws -> [ProviderSnapshot] {
        try await request("/api/providers/refresh", method: "POST")
    }

    public func updateProvider(id: String, patch: ProviderConfigPatch) async throws -> ProviderSnapshot {
        try await request("/api/providers/\(encodePath(id))", method: "PATCH", body: patch)
    }

    public func createProvider(_ input: CreateProviderInstancePayload) async throws -> ProviderSnapshot {
        try await request("/api/providers", method: "POST", body: input)
    }

    public func deleteProvider(id: String) async throws {
        try await requestVoid("/api/providers/\(encodePath(id))", method: "DELETE")
    }

    public func listAcpRegistry(refresh: Bool = false) async throws -> [AcpRegistryAgentSummary] {
        try await request(refresh ? "/api/acp-registry?refresh=1" : "/api/acp-registry", method: "GET")
    }

    public func installAcpAgent(agentId: String, name: String? = nil) async throws -> ProviderSnapshot {
        struct Body: Encodable { let agentId: String; let name: String? }
        return try await request("/api/acp-registry/install", method: "POST", body: Body(agentId: agentId, name: name))
    }

    public func listProviderAuth() async throws -> [ProviderAuthInfo] {
        try await request("/api/provider-auth", method: "GET")
    }

    public func getProviderAuth(id: String) async throws -> ProviderAuthInfo {
        try await request("/api/provider-auth/\(encodePath(id))", method: "GET")
    }

    public func saveProviderApiKey(id: String, apiKey: String) async throws -> SaveProviderApiKeyResponse {
        struct Body: Encodable { let apiKey: String }
        return try await request(
            "/api/provider-auth/\(encodePath(id))/api-key", method: "PUT", body: Body(apiKey: apiKey))
    }

    public func removeProviderApiKey(id: String) async throws -> ProviderAuthInfo {
        try await request("/api/provider-auth/\(encodePath(id))/api-key", method: "DELETE")
    }

    public func signOutProvider(id: String) async throws -> ProviderAuthInfo {
        struct Empty: Encodable {}
        return try await request("/api/provider-auth/\(encodePath(id))/sign-out", method: "POST", body: Empty())
    }

    public func startProviderLogin(id: String) async throws -> ProviderLoginSession {
        struct Empty: Encodable {}
        return try await request("/api/provider-auth/\(encodePath(id))/login", method: "POST", body: Empty())
    }

    public func getProviderLogin(id: String, sessionId: String) async throws -> ProviderLoginSession {
        try await request("/api/provider-auth/\(encodePath(id))/login/\(encodePath(sessionId))", method: "GET")
    }

    public func submitProviderLoginCode(
        id: String, sessionId: String, code: String
    ) async throws -> ProviderLoginSession {
        struct Body: Encodable { let code: String }
        return try await request(
            "/api/provider-auth/\(encodePath(id))/login/\(encodePath(sessionId))/code",
            method: "POST", body: Body(code: code))
    }

    public func cancelProviderLogin(id: String, sessionId: String) async throws -> ProviderLoginSession {
        try await request("/api/provider-auth/\(encodePath(id))/login/\(encodePath(sessionId))", method: "DELETE")
    }

    public func ensureScratchProject() async throws -> Project {
        struct Empty: Encodable {}
        return try await request("/api/projects/scratch", method: "POST", body: Empty())
    }

    public func createProject(name: String, path: String) async throws -> Project {
        struct Body: Encodable { let name: String; let path: String }
        return try await request("/api/projects", method: "POST", body: Body(name: name, path: path))
    }

    public func deleteProject(id: String) async throws {
        try await requestVoid("/api/projects/\(encodePath(id))", method: "DELETE")
    }

    public func listDirectory(path: String? = nil) async throws -> DirectoryListing {
        var endpoint = "/api/fs/list"
        if let path, !path.isEmpty,
            let encoded = path.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)
        {
            endpoint += "?path=\(encoded)"
        }
        return try await request(endpoint, method: "GET")
    }

    public func getModelTiers() async throws -> ScopedModelTierConfigs {
        try await request("/api/model-tiers", method: "GET")
    }

    public func setModelStackEnabled(_ enabled: Bool) async throws -> ScopedModelTierConfigs {
        struct Body: Encodable { let enabled: Bool }
        return try await request("/api/model-tiers/enabled", method: "PUT", body: Body(enabled: enabled))
    }

    public func updateGlobalModelTiers(_ config: ModelTierConfig) async throws -> ScopedModelTierConfigs {
        struct Scope: Encodable { let kind = "global" }
        struct Body: Encodable { let scope = Scope(); let config: ModelTierConfig }
        return try await request("/api/model-tiers", method: "PUT", body: Body(config: config))
    }

    public func getModelStackSync() async throws -> GlobalModelStackSyncSnapshot {
        try await request("/api/model-tiers/sync", method: "GET")
    }

    public func putModelStackSync(_ snapshot: GlobalModelStackSyncSnapshot) async throws {
        _ = try await sendRaw("/api/model-tiers/sync", method: "PUT", body: snapshot)
    }

    public func listSkills() async throws -> [ScuttleSkill] {
        try await request("/api/skills", method: "GET")
    }

    public func updateSkillSettings(enabled: Bool) async throws -> SkillSettings {
        struct Body: Encodable { let enabled: Bool }
        return try await request("/api/skill-settings", method: "PATCH", body: Body(enabled: enabled))
    }

    public func rescanSkills() async throws -> [ScuttleSkill] {
        struct Empty: Encodable {}
        return try await request("/api/skill-sources/rescan", method: "POST", body: Empty())
    }

    public func listMcpServers() async throws -> [ExternalMcpServer] {
        try await request("/api/mcp-servers", method: "GET")
    }

    public func createMcpServer(_ payload: CreateExternalMcpServerPayload) async throws -> ExternalMcpServer {
        try await request("/api/mcp-servers", method: "POST", body: payload)
    }

    public func toggleMcpServer(id: String, enabled: Bool) async throws -> ExternalMcpServer {
        struct Body: Encodable { let enabled: Bool }
        return try await request("/api/mcp-servers/\(encodePath(id))", method: "PATCH", body: Body(enabled: enabled))
    }

    public func testMcpServer(id: String) async throws -> TestExternalMcpServerResult {
        struct Empty: Encodable {}
        return try await request("/api/mcp-servers/\(encodePath(id))/test", method: "POST", body: Empty())
    }

    public func deleteMcpServer(id: String) async throws {
        try await requestVoid("/api/mcp-servers/\(encodePath(id))", method: "DELETE")
    }

    public func listSchedules() async throws -> [ScheduledTask] {
        try await request("/api/schedules", method: "GET")
    }

    public func createSchedule(_ payload: CreateScheduledTaskPayload) async throws -> ScheduledTask {
        try await request("/api/schedules", method: "POST", body: payload)
    }

    public func toggleSchedule(id: String, enabled: Bool) async throws -> ScheduledTask {
        struct Body: Encodable { let enabled: Bool }
        return try await request("/api/schedules/\(encodePath(id))", method: "PATCH", body: Body(enabled: enabled))
    }

    public func runScheduleNow(id: String) async throws {
        struct Empty: Encodable {}
        _ = try await sendRaw("/api/schedules/\(encodePath(id))/run", method: "POST", body: Empty())
    }

    public func deleteSchedule(id: String) async throws {
        try await requestVoid("/api/schedules/\(encodePath(id))", method: "DELETE")
    }

    public func getUsageReport(range: String = "7d", provider: String = "all") async throws -> UsageReport {
        try await request("/api/usage?range=\(encodePath(range))&provider=\(encodePath(provider))", method: "GET")
    }

    public func getUsageLimits(refresh: Bool = false) async throws -> UsageLimitsReport {
        try await request(refresh ? "/api/usage/limits?refresh=1" : "/api/usage/limits", method: "GET")
    }

    public func createAgent(_ payload: CreateAgentPayload) async throws -> AgentItem {
        try await request("/api/agents", method: "POST", body: payload)
    }

    func updateAgent(
        id: String,
        name: String?,
        avatar: BotAvatar?,
        pinned: Bool? = nil,
        useGlobalContext: Bool? = nil
    ) async throws -> AgentItem {
        struct Body: Encodable {
            let name: String?
            let avatar: BotAvatar?
            let pinned: Bool?
            let useGlobalContext: Bool?
        }

        return try await request(
            "/api/agents/\(encodePath(id))", method: "PATCH",
            body: Body(name: name, avatar: avatar, pinned: pinned, useGlobalContext: useGlobalContext))
    }

    func deleteAgent(id: String) async throws {
        try await requestVoid("/api/agents/\(encodePath(id))", method: "DELETE")
    }
}
