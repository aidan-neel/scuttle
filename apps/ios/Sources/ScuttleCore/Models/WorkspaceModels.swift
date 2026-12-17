import Foundation

public struct ModelSelection: Codable, Sendable, Equatable {
    public let providerId: String
    public let providerKind: String
    public let model: String
    public let effort: String?

    public init(providerId: String, providerKind: String, model: String, effort: String? = nil) {
        self.providerId = providerId
        self.providerKind = providerKind
        self.model = model
        self.effort = effort
    }

    public var displayName: String {
        model
            .split(separator: "/")
            .last
            .map(String.init) ?? model
    }
}

public struct ProviderModelInfo: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let label: String?
    public let efforts: [String]?
    public let defaultEffort: String?

    public init(id: String, label: String? = nil, efforts: [String]? = nil, defaultEffort: String? = nil) {
        self.id = id
        self.label = label
        self.efforts = efforts
        self.defaultEffort = defaultEffort
    }

    private enum ServerKeys: CodingKey { case slug, name }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        let server = try decoder.container(keyedBy: ServerKeys.self)
        id = try values.decodeIfPresent(String.self, forKey: .id) ?? server.decode(String.self, forKey: .slug)
        label = try values.decodeIfPresent(String.self, forKey: .label)
            ?? server.decodeIfPresent(String.self, forKey: .name)
        efforts = try values.decodeIfPresent([String].self, forKey: .efforts)
        defaultEffort = try values.decodeIfPresent(String.self, forKey: .defaultEffort)
    }

    public var displayName: String { label ?? id }
}

public struct ProviderSnapshot: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let name: String?
    public let enabled: Bool?
    public let status: String?
    public let version: String?
    public let binaryPath: String?
    public let resolvedPath: String?
    public let launchArgs: String?
    public let defaultModel: String?
    public let defaultEffort: String?
    public let authMethod: String?
    public let isBuiltIn: Bool?
    public let message: String?
    public let setupHint: String?
    public let models: [ProviderModelInfo]?

    public init(
        id: String,
        kind: String,
        name: String? = nil,
        enabled: Bool? = true,
        status: String? = "ready",
        version: String? = nil,
        binaryPath: String? = nil,
        resolvedPath: String? = nil,
        launchArgs: String? = nil,
        defaultModel: String? = nil,
        defaultEffort: String? = nil,
        authMethod: String? = nil,
        isBuiltIn: Bool? = nil,
        message: String? = nil,
        setupHint: String? = nil,
        models: [ProviderModelInfo]? = nil
    ) {
        self.id = id
        self.kind = kind
        self.name = name
        self.enabled = enabled
        self.status = status
        self.version = version
        self.binaryPath = binaryPath
        self.resolvedPath = resolvedPath
        self.launchArgs = launchArgs
        self.defaultModel = defaultModel
        self.defaultEffort = defaultEffort
        self.authMethod = authMethod
        self.isBuiltIn = isBuiltIn
        self.message = message
        self.setupHint = setupHint
        self.models = models
    }

    public var displayName: String {
        name ?? kind.replacingOccurrences(of: "-", with: " ").capitalized
    }
    public var isReady: Bool {
        guard enabled != false else { return false }
        guard let status else { return true }
        return status == "ready"
    }
}

public struct Project: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let path: String
    public let isGitRepo: Bool
    public let isScratch: Bool?
    public let defaultBranch: String
    public let createdAt: String
    public let updatedAt: String
    public let environment: EnvironmentBinding?
    public let folderMissing: Bool?

    public var canCreateLocalThread: Bool { environment == nil && folderMissing != true }

    public init(
        id: String,
        name: String,
        path: String,
        isGitRepo: Bool,
        isScratch: Bool? = false,
        defaultBranch: String,
        createdAt: String,
        updatedAt: String,
        environment: EnvironmentBinding? = nil,
        folderMissing: Bool? = nil
    ) {
        self.environment = environment
        self.folderMissing = folderMissing
        self.id = id
        self.name = name
        self.path = path
        self.isGitRepo = isGitRepo
        self.isScratch = isScratch
        self.defaultBranch = defaultBranch
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public enum ThreadStatus: Codable, Sendable, Equatable {
    case idle
    case running(startedAt: String, phase: String)
    case needsInput(approvalId: String)
    case error(message: String)

    private enum CodingKeys: String, CodingKey {
        case kind, startedAt, phase, approvalId, message
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "running":
            self = .running(
                startedAt: try c.decodeIfPresent(String.self, forKey: .startedAt) ?? "",
                phase: try c.decodeIfPresent(String.self, forKey: .phase) ?? "working"
            )
        case "needs-input":
            self = .needsInput(
                approvalId: try c.decodeIfPresent(String.self, forKey: .approvalId) ?? ""
            )
        case "error":
            self = .error(
                message: try c.decodeIfPresent(String.self, forKey: .message) ?? "Error"
            )
        default:
            self = .idle
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .idle:
            try c.encode("idle", forKey: .kind)
        case .running(let startedAt, let phase):
            try c.encode("running", forKey: .kind)
            try c.encode(startedAt, forKey: .startedAt)
            try c.encode(phase, forKey: .phase)
        case .needsInput(let approvalId):
            try c.encode("needs-input", forKey: .kind)
            try c.encode(approvalId, forKey: .approvalId)
        case .error(let message):
            try c.encode("error", forKey: .kind)
            try c.encode(message, forKey: .message)
        }
    }

    public var isRunning: Bool {
        if case .running = self { return true }
        return false
    }

    public var isNeedsInput: Bool {
        if case .needsInput = self { return true }
        return false
    }
}

public struct ThreadItem: Codable, Sendable, Equatable, Identifiable {
    public struct Worker: Codable, Sendable, Equatable {
        public let parentThreadId: String
        public let title: String
    }

    public let id: String
    public let worker: Worker?
    public let projectId: String
    public let projectName: String
    public let title: String
    public let runtime: String
    public let branch: String
    public let cwd: String
    public let modelSelection: ModelSelection
    public let runtimeMode: String
    public let interactionMode: String
    public internal(set) var status: ThreadStatus
    public let costUsd: Double?
    public let pinnedAt: String?
    public let archivedAt: String?
    public let unreadAt: String?
    public let activeSummary: String?
    public let environment: EnvironmentBinding?
    public let pendingEnvironmentMove: PendingEnvironmentMove?
    public let remoteThreadId: String?
    public let createdAt: String
    public let updatedAt: String

    public var isWorker: Bool {
        worker != nil
    }

    public init(
        id: String,
        worker: Worker? = nil,
        projectId: String,
        projectName: String,
        title: String,
        runtime: String = "local",
        branch: String = "main",
        cwd: String = "",
        modelSelection: ModelSelection,
        runtimeMode: String = "full-access",
        interactionMode: String = "default",
        status: ThreadStatus = .idle,
        costUsd: Double? = nil,
        pinnedAt: String? = nil,
        archivedAt: String? = nil,
        unreadAt: String? = nil,
        activeSummary: String? = nil,
        environment: EnvironmentBinding? = nil,
        pendingEnvironmentMove: PendingEnvironmentMove? = nil,
        remoteThreadId: String? = nil,
        createdAt: String,
        updatedAt: String
    ) {
        self.id = id
        self.worker = worker
        self.projectId = projectId
        self.projectName = projectName
        self.title = title
        self.runtime = runtime
        self.branch = branch
        self.cwd = cwd
        self.modelSelection = modelSelection
        self.runtimeMode = runtimeMode
        self.interactionMode = interactionMode
        self.status = status
        self.costUsd = costUsd
        self.pinnedAt = pinnedAt
        self.archivedAt = archivedAt
        self.unreadAt = unreadAt
        self.activeSummary = activeSummary
        self.environment = environment
        self.pendingEnvironmentMove = pendingEnvironmentMove
        self.remoteThreadId = remoteThreadId
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct ActivityItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let turnId: String
    public let threadId: String
    public let kind: String
    public let label: String
    public let activeLabel: String
    public let detail: String?
    public let status: String
    public let startedAt: String
    public let completedAt: String?
    public let durationMs: Double?

    public init(
        id: String,
        turnId: String,
        threadId: String,
        kind: String,
        label: String,
        activeLabel: String,
        detail: String? = nil,
        status: String,
        startedAt: String,
        completedAt: String? = nil,
        durationMs: Double? = nil
    ) {
        self.id = id
        self.turnId = turnId
        self.threadId = threadId
        self.kind = kind
        self.label = label
        self.activeLabel = activeLabel
        self.detail = detail
        self.status = status
        self.startedAt = startedAt
        self.completedAt = completedAt
        self.durationMs = durationMs
    }
}

public struct ApprovalOption: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let label: String
    public let description: String?

    public init(id: String, label: String, description: String? = nil) {
        self.id = id
        self.label = label
        self.description = description
    }
}

public struct PendingApproval: Codable, Sendable, Equatable, Identifiable {
    public let assistantMessageOffset: Int?
    public let id: String
    public let threadId: String
    public let turnId: String
    public let kind: String
    public let title: String
    public let description: String?
    public let command: String?
    public let options: [ApprovalOption]
    public let questions: [InputQuestion]?
    public let status: String
    public let selectedOptionId: String?
    public let createdAt: String

    public init(
        id: String,
        threadId: String,
        turnId: String,
        kind: String = "permission",
        title: String,
        description: String? = nil,
        command: String? = nil,
        options: [ApprovalOption],
        questions: [InputQuestion]? = nil,
        status: String = "pending",
        selectedOptionId: String? = nil,
        assistantMessageOffset: Int? = nil,
        createdAt: String
    ) {
        self.assistantMessageOffset = assistantMessageOffset
        self.id = id
        self.threadId = threadId
        self.turnId = turnId
        self.kind = kind
        self.title = title
        self.description = description
        self.command = command
        self.options = options
        self.questions = questions
        self.status = status
        self.selectedOptionId = selectedOptionId
        self.createdAt = createdAt
    }

    public var isPending: Bool { status == "pending" }

    public func withStatus(_ status: String) -> PendingApproval {
        PendingApproval(
            id: id, threadId: threadId, turnId: turnId, kind: kind, title: title,
            description: description, command: command, options: options, questions: questions,
            status: status, selectedOptionId: selectedOptionId,
            assistantMessageOffset: assistantMessageOffset, createdAt: createdAt)
    }
}

public struct TurnUsage: Codable, Sendable, Equatable {
    public let inputTokens: Double
    public let outputTokens: Double
    public let cacheReadTokens: Double?
    public let cacheCreationTokens: Double?
}

public struct ThreadTurn: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let threadId: String
    public let origin: String?
    public let userMessage: String
    public let attachments: [ThreadAttachment]?
    public let assistantMessage: String
    public let thinkingText: String
    public let status: String
    public let startedAt: String
    public let completedAt: String?
    public let durationMs: Double?
    public let costUsd: Double?
    public let usage: TurnUsage?
    public let error: String?
    public let modelSelection: ModelSelection
    public internal(set) var activities: [ActivityItem]
    public internal(set) var approvals: [PendingApproval]

    public init(
        id: String,
        threadId: String,
        origin: String? = "user",
        userMessage: String,
        attachments: [ThreadAttachment]? = nil,
        assistantMessage: String = "",
        thinkingText: String = "",
        status: String = "completed",
        startedAt: String,
        completedAt: String? = nil,
        durationMs: Double? = nil,
        costUsd: Double? = nil,
        usage: TurnUsage? = nil,
        error: String? = nil,
        modelSelection: ModelSelection,
        activities: [ActivityItem] = [],
        approvals: [PendingApproval] = []
    ) {
        self.id = id
        self.threadId = threadId
        self.origin = origin
        self.userMessage = userMessage
        self.attachments = attachments
        self.assistantMessage = assistantMessage
        self.thinkingText = thinkingText
        self.status = status
        self.startedAt = startedAt
        self.completedAt = completedAt
        self.durationMs = durationMs
        self.costUsd = costUsd
        self.usage = usage
        self.error = error
        self.modelSelection = modelSelection
        self.activities = activities
        self.approvals = approvals
    }
}

public struct QueuedTurn: Codable, Sendable, Equatable, Identifiable {
    public internal(set) var attachments: [ThreadAttachment]?
    public let id: String
    public let threadId: String
    public let prompt: String
    public let status: String
    public let position: Int
}

public struct ThreadDetail: Codable, Sendable, Equatable {
    public internal(set) var thread: ThreadItem
    public internal(set) var turns: [ThreadTurn]
    public internal(set) var environmentHandoffs: [EnvironmentHandoff]?
    public internal(set) var queuedTurns: [QueuedTurn]?

    public init(thread: ThreadItem, turns: [ThreadTurn], environmentHandoffs: [EnvironmentHandoff]? = nil) {
        self.thread = thread
        self.turns = turns
        self.environmentHandoffs = environmentHandoffs
    }

    public var pendingApprovals: [PendingApproval] {
        guard let latest = turns.last, latest.status == "running" else { return [] }
        return latest.approvals.filter(\.isPending)
    }

    public func pendingApprovals(for turn: ThreadTurn) -> [PendingApproval] {
        guard let latest = turns.last, latest.id == turn.id, latest.status == "running" else { return [] }
        return latest.approvals.filter(\.isPending)
    }
}
