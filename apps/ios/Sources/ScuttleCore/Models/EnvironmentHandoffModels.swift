import Foundation

public struct EnvironmentBinding: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

public struct PendingEnvironmentMove: Codable, Sendable, Equatable {
    public let to: EnvironmentBinding?
    public let queuedAt: String

    public init(to: EnvironmentBinding?, queuedAt: String) {
        self.to = to
        self.queuedAt = queuedAt
    }
}

public struct EnvironmentHandoff: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let threadId: String
    public let afterTurnId: String?
    public let from: EnvironmentBinding?
    public let to: EnvironmentBinding?
    public let fromCwd: String
    public let toCwd: String
    public let summary: String
    public let createdAt: String

    public init(
        id: String,
        threadId: String,
        afterTurnId: String? = nil,
        from: EnvironmentBinding? = nil,
        to: EnvironmentBinding? = nil,
        fromCwd: String,
        toCwd: String,
        summary: String,
        createdAt: String
    ) {
        self.id = id
        self.threadId = threadId
        self.afterTurnId = afterTurnId
        self.from = from
        self.to = to
        self.fromCwd = fromCwd
        self.toCwd = toCwd
        self.summary = summary
        self.createdAt = createdAt
    }
}

public struct MoveEnvironmentPayload: Encodable, Sendable {
    public let targetEnvironmentId: String?
    public let targetCwd: String?
    public let targetProjectId: String?
    public let discardRemoteWork: Bool?
    public let finishMove: Bool?

    public init(
        targetEnvironmentId: String?,
        targetCwd: String? = nil,
        targetProjectId: String? = nil,
        discardRemoteWork: Bool? = nil,
        finishMove: Bool? = nil
    ) {
        self.targetEnvironmentId = targetEnvironmentId
        self.targetCwd = targetCwd
        self.targetProjectId = targetProjectId
        self.discardRemoteWork = discardRemoteWork
        self.finishMove = finishMove
    }

    private enum CodingKeys: String, CodingKey {
        case targetEnvironmentId, targetCwd, targetProjectId, discardRemoteWork, finishMove
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let targetEnvironmentId {
            try container.encode(targetEnvironmentId, forKey: .targetEnvironmentId)
        } else {
            try container.encodeNil(forKey: .targetEnvironmentId)
        }
        if let targetCwd, !targetCwd.isEmpty {
            try container.encode(targetCwd, forKey: .targetCwd)
        }
        try container.encodeIfPresent(targetProjectId, forKey: .targetProjectId)
        try container.encodeIfPresent(discardRemoteWork, forKey: .discardRemoteWork)
        try container.encodeIfPresent(finishMove, forKey: .finishMove)
    }
}

public struct MoveThreadEnvironmentResponse: Decodable, Sendable {
    public let agent: AgentItem?
    public let thread: ThreadItem
    public let handoff: EnvironmentHandoff
}

public struct QueueEnvironmentMovePayload: Encodable, Sendable {
    public let targetEnvironmentId: String?

    public init(targetEnvironmentId: String?) {
        self.targetEnvironmentId = targetEnvironmentId
    }

    private enum CodingKeys: String, CodingKey {
        case targetEnvironmentId
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let targetEnvironmentId {
            try container.encode(targetEnvironmentId, forKey: .targetEnvironmentId)
        } else {
            try container.encodeNil(forKey: .targetEnvironmentId)
        }
    }
}

public struct QueueEnvironmentMoveResponse: Decodable, Sendable {
    public let kind: String
    public let thread: ThreadItem
    public let handoff: EnvironmentHandoff?
}
