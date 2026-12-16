import Foundation

public enum RemoteSyncState: Codable, Sendable, Equatable {
    case live(at: String)
    case stale(at: String?, reason: String, message: String)

    private enum CodingKeys: String, CodingKey {
        case kind, at, reason, message
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "live":
            self = .live(at: try c.decode(String.self, forKey: .at))
        case "stale":
            self = .stale(
                at: try c.decodeIfPresent(String.self, forKey: .at),
                reason: try c.decode(String.self, forKey: .reason),
                message: try c.decode(String.self, forKey: .message)
            )
        default:
            self = .stale(
                at: try c.decodeIfPresent(String.self, forKey: .at),
                reason: kind,
                message: try c.decodeIfPresent(String.self, forKey: .message) ?? ""
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .live(let at):
            try c.encode("live", forKey: .kind)
            try c.encode(at, forKey: .at)
        case .stale(let at, let reason, let message):
            try c.encode("stale", forKey: .kind)
            try c.encodeIfPresent(at, forKey: .at)
            try c.encode(reason, forKey: .reason)
            try c.encode(message, forKey: .message)
        }
    }
}

public struct RemoteWorkerRef: Codable, Sendable, Equatable {
    public let environment: EnvironmentBinding
    public let threadId: String
    public let delegationId: String
    public let sync: RemoteSyncState

    public init(
        environment: EnvironmentBinding,
        threadId: String,
        delegationId: String,
        sync: RemoteSyncState
    ) {
        self.environment = environment
        self.threadId = threadId
        self.delegationId = delegationId
        self.sync = sync
    }
}

public struct AgentDelegationItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let agentId: String?
    public let parentThreadId: String
    public let childThreadId: String
    public let key: String?
    public let link: String?
    public let role: String
    public let kind: String
    public let title: String
    public let brief: String
    public let modelSelection: ModelSelection
    public let status: String
    public let bounceCount: Int
    public let maxBounces: Int
    public let issueId: String?
    public let prUrl: String?
    public let resultSummary: String?
    public let parentNotifiedAt: String?
    public let createdAt: String
    public let completedAt: String?
    public let remote: RemoteWorkerRef?

    public init(
        id: String,
        agentId: String? = nil,
        parentThreadId: String,
        childThreadId: String,
        key: String? = nil,
        link: String? = nil,
        role: String,
        kind: String,
        title: String,
        brief: String,
        modelSelection: ModelSelection,
        status: String,
        bounceCount: Int,
        maxBounces: Int,
        issueId: String? = nil,
        prUrl: String? = nil,
        resultSummary: String? = nil,
        parentNotifiedAt: String? = nil,
        createdAt: String,
        completedAt: String? = nil,
        remote: RemoteWorkerRef? = nil
    ) {
        self.id = id
        self.agentId = agentId
        self.parentThreadId = parentThreadId
        self.childThreadId = childThreadId
        self.key = key
        self.link = link
        self.role = role
        self.kind = kind
        self.title = title
        self.brief = brief
        self.modelSelection = modelSelection
        self.status = status
        self.bounceCount = bounceCount
        self.maxBounces = maxBounces
        self.issueId = issueId
        self.prUrl = prUrl
        self.resultSummary = resultSummary
        self.parentNotifiedAt = parentNotifiedAt
        self.createdAt = createdAt
        self.completedAt = completedAt
        self.remote = remote
    }

    public var isActive: Bool {
        status == "queued" || status == "running" || status == "waiting_parent"
    }
}

public struct AgentDelegationQuestionItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let delegationId: String
    public let agentId: String?
    public let childThreadId: String
    public let parentThreadId: String
    public let parentTurnId: String?
    public let kind: String
    public let question: String
    public let attempted: String?
    public let context: String?
    public let status: String
    public let answer: String?
    public let error: String?
    public let bounceNumber: Int
    public let createdAt: String
    public let answeredAt: String?

    public init(
        id: String,
        delegationId: String,
        agentId: String? = nil,
        childThreadId: String,
        parentThreadId: String,
        parentTurnId: String? = nil,
        kind: String,
        question: String,
        attempted: String? = nil,
        context: String? = nil,
        status: String,
        answer: String? = nil,
        error: String? = nil,
        bounceNumber: Int,
        createdAt: String,
        answeredAt: String? = nil
    ) {
        self.id = id
        self.delegationId = delegationId
        self.agentId = agentId
        self.childThreadId = childThreadId
        self.parentThreadId = parentThreadId
        self.parentTurnId = parentTurnId
        self.kind = kind
        self.question = question
        self.attempted = attempted
        self.context = context
        self.status = status
        self.answer = answer
        self.error = error
        self.bounceNumber = bounceNumber
        self.createdAt = createdAt
        self.answeredAt = answeredAt
    }

    public var isPending: Bool { status == "pending" }
}
