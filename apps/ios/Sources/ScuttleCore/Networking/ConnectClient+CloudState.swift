import Foundation

extension ConnectClient {
    public func listCloudAgents(token: String) async throws -> [CloudAgent] {
        let snapshot: CloudAgentsSnapshot = try await request("/v1/agents", method: "GET", token: token)
        return snapshot.agents.filter { $0.deletedAt == nil }
    }

    public func swapCloudAgentEnvironment(
        token: String,
        agentId: String,
        payload: SwapCloudEnvironmentPayload
    ) async throws -> CloudAgent {
        try await request(
            "/v1/agents/\(encodePath(agentId))/environment",
            method: "POST",
            token: token,
            body: payload
        )
    }

    public func listCloudThreads(token: String) async throws -> [CloudThread] {
        let snapshot: CloudThreadsSnapshot = try await request("/v1/threads", method: "GET", token: token)
        return snapshot.threads.filter { $0.deletedAt == nil }
    }

    public func getCloudThreadDetail(token: String, threadId: String) async throws -> CloudThreadDetailResponse {
        try await request(
            "/v1/threads/\(encodePath(threadId))",
            method: "GET",
            token: token
        )
    }

    public func swapCloudThreadEnvironment(
        token: String,
        threadId: String,
        payload: SwapCloudEnvironmentPayload
    ) async throws -> CloudThread {
        try await request(
            "/v1/threads/\(encodePath(threadId))/environment",
            method: "POST",
            token: token,
            body: payload
        )
    }

    public func getCloudGlobalAgentContext(token: String) async throws -> CloudGlobalAgentContext {
        try await request("/v1/global-agent-context", method: "GET", token: token)
    }

    public func putCloudGlobalAgentContext(token: String, content: String) async throws -> CloudGlobalAgentContext {
        struct Body: Encodable { let content: String }
        return try await request(
            "/v1/global-agent-context",
            method: "PUT",
            token: token,
            body: Body(content: content)
        )
    }

    public func registerPushDevice(token: String, payload: RegisterPushDevicePayload) async throws {
        try await requestVoid("/v1/push/devices", method: "POST", token: token, body: payload)
    }

    public func unregisterPushDevice(token: String, deviceToken: String) async throws {
        try await requestVoid(
            "/v1/push/devices/\(encodePath(deviceToken))",
            method: "DELETE",
            token: token
        )
    }

    func encodePath(_ segment: String) -> String {
        segment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? segment
    }
}
