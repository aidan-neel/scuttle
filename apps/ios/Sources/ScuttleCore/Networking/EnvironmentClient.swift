import Foundation

public struct CreateThreadPayload: Encodable, Sendable {
    public let projectId: String
    public let prompt: String
    public let title: String?
    public let runtime: String
    public let branch: String
    public let modelSelection: ModelSelection
    public let runtimeMode: String?
    public let interactionMode: String?
    public let attachments: [ThreadAttachment]?

    public init(
        projectId: String,
        prompt: String,
        title: String? = nil,
        runtime: String = "local",
        branch: String = "main",
        modelSelection: ModelSelection,
        runtimeMode: String? = "full-access",
        interactionMode: String? = nil,
        attachments: [ThreadAttachment]? = nil
    ) {
        self.projectId = projectId
        self.prompt = prompt
        self.title = title
        self.runtime = runtime
        self.branch = branch
        self.modelSelection = modelSelection
        self.runtimeMode = runtimeMode
        self.interactionMode = interactionMode
        self.attachments = attachments
    }
}

public struct SendTurnPayload: Encodable, Sendable {
    public let prompt: String
    public let mode: String?
    public let modelSelection: ModelSelection?
    public let runtimeMode: String?
    public let interactionMode: String?
    public let attachments: [ThreadAttachment]?

    public init(
        prompt: String,
        mode: String? = "auto",
        modelSelection: ModelSelection? = nil,
        runtimeMode: String? = "full-access",
        interactionMode: String? = nil,
        attachments: [ThreadAttachment]? = nil
    ) {
        self.prompt = prompt
        self.mode = mode
        self.modelSelection = modelSelection
        self.runtimeMode = runtimeMode
        self.interactionMode = interactionMode
        self.attachments = attachments
    }
}

public enum SendTurnOutcome: Sendable {
    case started(ThreadTurn)
    case queued
}

public struct SendTurnResponse: Decodable, Sendable {
    public let kind: String?
    public let turn: ThreadTurn?
}

public final class EnvironmentClient: Sendable {
    public let baseURL: String
    public let authToken: String?
    let transport: any HTTPTransport
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    public init(
        baseURL: String,
        authToken: String?,
        transport: any HTTPTransport = URLSessionHTTPTransport()
    ) {
        self.baseURL = URLNormalization.cleanBase(baseURL)
        self.authToken = authToken
        self.transport = transport
    }

    public func getWorkspace() async throws -> WorkspaceSnapshot {
        try await request("/api/workspace", method: "GET")
    }

    public func getThreadDetail(threadId: String) async throws -> ThreadDetail {
        let encoded = encodePath(threadId)
        return try await request("/api/threads/\(encoded)", method: "GET")
    }

    public func createThread(_ payload: CreateThreadPayload) async throws -> ThreadDetail {
        try await request("/api/threads", method: "POST", body: payload)
    }

    public func sendTurn(threadId: String, payload: SendTurnPayload) async throws -> SendTurnOutcome {
        let encoded = encodePath(threadId)
        let data = try await sendRaw("/api/threads/\(encoded)/turns", method: "POST", body: payload)
        if let wrapped = try? decoder.decode(SendTurnResponse.self, from: data) {
            if wrapped.kind == "queued" { return .queued }
            if let turn = wrapped.turn { return .started(turn) }
        }
        if let turn = try? decoder.decode(ThreadTurn.self, from: data) { return .started(turn) }
        throw APIError(statusCode: 0, message: "Couldn’t confirm delivery. Check the conversation before retrying.")
    }

    func cancelQueuedTurn(threadId: String, id: String) async throws {
        try await requestVoid("/api/threads/\(encodePath(threadId))/queue/\(encodePath(id))", method: "DELETE")
    }

    public func interruptTurn(threadId: String) async throws {
        let encoded = encodePath(threadId)
        try await requestVoid("/api/threads/\(encoded)/interrupt", method: "POST")
    }

    public func respondApproval(threadId: String, approvalId: String, response: RespondApprovalPayload) async throws {
        let t = encodePath(threadId)
        let a = encodePath(approvalId)
        _ = try await sendRaw("/api/threads/\(t)/approvals/\(a)", method: "POST", body: response)
    }

    public func deleteThread(threadId: String) async throws {
        let encoded = encodePath(threadId)
        try await requestVoid("/api/threads/\(encoded)", method: "DELETE")
    }

    public func renameThread(threadId: String, title: String) async throws -> ThreadItem {
        struct Body: Encodable { let title: String }
        let encoded = encodePath(threadId)
        return try await request("/api/threads/\(encoded)/rename", method: "POST", body: Body(title: title))
    }

    public func triggerAgentCheckIn(agentId: String) async throws {
        struct Empty: Encodable {}
        let encoded = encodePath(agentId)
        _ = try await sendRaw("/api/agents/\(encoded)/checkins", method: "POST", body: Empty())
    }

    public func moveThread(
        threadId: String,
        targetEnvironmentId: String?,
        targetCwd: String? = nil,
        targetProjectId: String? = nil,
        discardRemoteWork: Bool? = nil,
        finishMove: Bool? = nil
    ) async throws -> MoveThreadEnvironmentResponse {
        let encoded = encodePath(threadId)
        return try await request(
            "/api/threads/\(encoded)/handoff-environment",
            method: "POST",
            body: MoveEnvironmentPayload(
                targetEnvironmentId: targetEnvironmentId,
                targetCwd: targetCwd,
                targetProjectId: targetProjectId,
                discardRemoteWork: discardRemoteWork,
                finishMove: finishMove
            )
        )
    }

    public func moveAgent(
        agentId: String,
        targetEnvironmentId: String?,
        targetCwd: String? = nil,
        targetProjectId: String? = nil,
        discardRemoteWork: Bool? = nil,
        finishMove: Bool? = nil
    ) async throws -> MoveThreadEnvironmentResponse {
        let encoded = encodePath(agentId)
        return try await request(
            "/api/agents/\(encoded)/handoff-environment",
            method: "POST",
            body: MoveEnvironmentPayload(
                targetEnvironmentId: targetEnvironmentId,
                targetCwd: targetCwd,
                targetProjectId: targetProjectId,
                discardRemoteWork: discardRemoteWork,
                finishMove: finishMove
            )
        )
    }

    public func queueThreadMove(
        threadId: String,
        targetEnvironmentId: String?
    ) async throws -> QueueEnvironmentMoveResponse {
        let encoded = encodePath(threadId)
        return try await request(
            "/api/threads/\(encoded)/environment-move",
            method: "POST",
            body: QueueEnvironmentMovePayload(targetEnvironmentId: targetEnvironmentId)
        )
    }

    func encodePath(_ segment: String) -> String {
        segment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? segment
    }

    func makeRequest(_ path: String, method: String, bodyData: Data? = nil) throws -> URLRequest {
        guard let url = URL(string: "\(baseURL)\(path)") else {
            throw APIError(statusCode: 0, message: "Invalid environment URL.")
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 30
        if let authToken {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        if let bodyData {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = bodyData
        }
        return req
    }

    func request<T: Decodable>(_ path: String, method: String) async throws -> T {
        let req = try makeRequest(path, method: method)
        let res = try await transport.send(req)
        try validate(res)
        return try decoder.decode(T.self, from: res.data)
    }

    func request<T: Decodable, B: Encodable>(_ path: String, method: String, body: B) async throws -> T {
        let data = try await sendRaw(path, method: method, body: body)
        return try decoder.decode(T.self, from: data)
    }

    func sendRaw<B: Encodable>(_ path: String, method: String, body: B) async throws -> Data {
        let bodyData = try encoder.encode(body)
        let req = try makeRequest(path, method: method, bodyData: bodyData)
        let res = try await transport.send(req)
        try validate(res)
        return res.data
    }

    func requestVoid(_ path: String, method: String) async throws {
        let req = try makeRequest(path, method: method)
        let res = try await transport.send(req)
        try validate(res)
    }

    func validate(_ res: HTTPResponseData) throws {
        guard (200..<300).contains(res.statusCode) else {
            struct Err: Decodable { let error: String? }
            let msg = (try? decoder.decode(Err.self, from: res.data))?.error ?? "HTTP \(res.statusCode)"
            throw APIError(statusCode: res.statusCode, message: msg)
        }
    }
}
