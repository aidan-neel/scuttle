import Foundation

public struct HTTPResponseData: Sendable {
    public let statusCode: Int
    public let data: Data

    public init(statusCode: Int, data: Data) {
        self.statusCode = statusCode
        self.data = data
    }
}

public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> HTTPResponseData
}

public struct URLSessionHTTPTransport: HTTPTransport {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func send(_ request: URLRequest) async throws -> HTTPResponseData {
        var request = request
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        return HTTPResponseData(statusCode: status, data: data)
    }
}

public struct APIError: Error, LocalizedError, Sendable, Equatable {
    public let statusCode: Int
    public let message: String

    public init(statusCode: Int, message: String) {
        self.statusCode = statusCode
        self.message = message
    }

    public var errorDescription: String? { message }
}

private struct ErrorBody: Decodable {
    let error: String?
}

public enum URLNormalization {
    public static func cleanBase(_ raw: String) -> String {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        return trimmed
    }

    public static func webSocketOrigin(_ httpBase: String) -> String {
        let clean = cleanBase(httpBase)
        if clean.hasPrefix("https://") {
            return "wss://" + clean.dropFirst("https://".count)
        }
        if clean.hasPrefix("http://") {
            return "ws://" + clean.dropFirst("http://".count)
        }
        return clean
    }

    public static func normalizePairingCode(_ raw: String) -> String {
        let allowed = Set("23456789ABCDEFGHJKMNPQRSTVWXYZ")
        let filtered = raw.uppercased().filter { allowed.contains($0) }
        let limited = String(filtered.prefix(8))
        if limited.count <= 4 { return limited }
        let idx = limited.index(limited.startIndex, offsetBy: 4)
        return "\(limited[..<idx])-\(limited[idx...])"
    }
}

public final class ConnectClient: Sendable {
    public static let defaultBaseURL = "https://api.usescuttle.com"

    public let baseURL: String
    private let transport: any HTTPTransport
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    public init(
        baseURL: String = ConnectClient.defaultBaseURL,
        transport: any HTTPTransport = URLSessionHTTPTransport()
    ) {
        self.baseURL = URLNormalization.cleanBase(baseURL)
        self.transport = transport
    }

    public func relayHTTPBaseURL(environmentId: String) -> String {
        let encoded = environmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environmentId
        return "\(baseURL)/v1/environments/\(encoded)/proxy"
    }

    public func relayWebSocketURL(environmentId: String, ticket: String) -> String {
        let encodedEnv = environmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environmentId
        let encodedTicket = ticket.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ticket
        return "\(URLNormalization.webSocketOrigin(baseURL))/v1/environments/\(encodedEnv)/ws?ticket=\(encodedTicket)"
    }

    public func loginWithPassword(email: String, password: String) async throws -> PasswordAuthResponse {
        struct Body: Encodable { let email: String; let password: String }
        return try await request("/v1/auth/password/login", method: "POST", body: Body(email: email, password: password))
    }

    public func signUpWithPassword(email: String, password: String, name: String? = nil) async throws -> PasswordAuthResponse {
        struct Body: Encodable { let email: String; let password: String; let name: String? }
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines)
        return try await request(
            "/v1/auth/password/signup",
            method: "POST",
            body: Body(email: email, password: password, name: (trimmed?.isEmpty ?? true) ? nil : trimmed)
        )
    }

    public func startDeviceAuth() async throws -> DeviceStartResponse {
        try await request("/v1/auth/device/start", method: "POST")
    }

    public func pollDeviceAuth(deviceCode: String) async throws -> DevicePollResponse {
        struct Body: Encodable { let deviceCode: String }
        return try await request("/v1/auth/device/poll", method: "POST", body: Body(deviceCode: deviceCode))
    }

    public func getMe(token: String) async throws -> AuthMeResponse {
        try await request("/v1/auth/me", method: "GET", token: token)
    }

    public func logout(token: String) async throws {
        try await requestVoid("/v1/auth/logout", method: "POST", token: token)
    }

    public func listEnvironments(token: String) async throws -> [LinkedEnvironment] {
        let response: EnvironmentListResponse = try await request("/v1/environments", method: "GET", token: token)
        return response.environments
    }

    public func approvePairing(token: String, code: String, name: String? = nil) async throws -> LinkedEnvironment {
        struct Body: Encodable { let code: String; let name: String? }
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines)
        let response: PairApproveResponse = try await request(
            "/v1/environments/pair/approve",
            method: "POST",
            token: token,
            body: Body(code: code, name: (trimmed?.isEmpty ?? true) ? nil : trimmed)
        )
        return response.environment
    }

    public func requestEnvironmentUpdate(token: String, environmentId: String) async throws {
        let encoded = environmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environmentId
        try await requestVoid("/v1/environments/\(encoded)/updates", method: "POST", token: token)
    }

    public func removeEnvironment(token: String, environmentId: String) async throws {
        let encoded = environmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environmentId
        try await requestVoid("/v1/environments/\(encoded)", method: "DELETE", token: token)
    }

    public func getSettings(token: String) async throws -> SettingsSnapshot {
        try await request("/v1/settings", method: "GET", token: token)
    }

    public func putSettings(token: String, baseVersion: Int, settings: SyncedSettings) async throws -> SettingsSnapshot {
        struct Body: Encodable { let baseVersion: Int; let settings: SyncedSettings }
        return try await request(
            "/v1/settings",
            method: "PUT",
            token: token,
            body: Body(baseVersion: baseVersion, settings: settings)
        )
    }

    public func createWsTicket(token: String, environmentId: String) async throws -> WsTicketResponse {
        let encoded = environmentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? environmentId
        return try await request("/v1/environments/\(encoded)/ws-ticket", method: "POST", token: token)
    }

    public func listCloudProjects(token: String) async throws -> [CloudProject] {
        let res: CloudProjectsSnapshot = try await request("/v1/projects", method: "GET", token: token)
        return res.projects.filter { $0.deletedAt == nil }
    }

    func buildRequest(path: String, method: String, token: String?, bodyData: Data?) throws -> URLRequest {
        guard let url = URL(string: "\(baseURL)\(path)") else {
            throw APIError(statusCode: 0, message: "Invalid Connect URL: \(baseURL)\(path)")
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 15
        if let token {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let bodyData {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = bodyData
        }
        return req
    }

    func request<T: Decodable>(
        _ path: String,
        method: String,
        token: String? = nil
    ) async throws -> T {
        let req = try buildRequest(path: path, method: method, token: token, bodyData: nil)
        let res = try await transport.send(req)
        try validate(res)
        return try decoder.decode(T.self, from: res.data)
    }

    func request<T: Decodable, B: Encodable>(
        _ path: String,
        method: String,
        token: String? = nil,
        body: B
    ) async throws -> T {
        let bodyData = try encoder.encode(body)
        let req = try buildRequest(path: path, method: method, token: token, bodyData: bodyData)
        let res = try await transport.send(req)
        try validate(res)
        return try decoder.decode(T.self, from: res.data)
    }

    func requestVoid(_ path: String, method: String, token: String? = nil) async throws {
        let req = try buildRequest(path: path, method: method, token: token, bodyData: nil)
        let res = try await transport.send(req)
        try validate(res)
    }

    func requestVoid<B: Encodable>(
        _ path: String,
        method: String,
        token: String? = nil,
        body: B
    ) async throws {
        let bodyData = try encoder.encode(body)
        let req = try buildRequest(path: path, method: method, token: token, bodyData: bodyData)
        let res = try await transport.send(req)
        try validate(res)
    }

    func validate(_ res: HTTPResponseData) throws {
        guard (200..<300).contains(res.statusCode) else {
            let parsed = try? decoder.decode(ErrorBody.self, from: res.data)
            let message = parsed?.error ?? "Request failed (HTTP \(res.statusCode))"
            throw APIError(statusCode: res.statusCode, message: message)
        }
    }
}
