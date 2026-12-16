import Foundation

extension EnvironmentClient {
    public func getGlobalAgentContext() async throws -> CloudGlobalAgentContext {
        try await request("/api/global-agent-context", method: "GET")
    }

    public func updateGlobalAgentContext(
        content: String,
        mode: String? = nil
    ) async throws -> CloudGlobalAgentContext {
        struct Body: Encodable {
            let content: String
            let mode: String?
        }
        return try await request(
            "/api/global-agent-context",
            method: "PUT",
            body: Body(content: content, mode: mode)
        )
    }
}
