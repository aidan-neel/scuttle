import Foundation

public enum CloudThreadStatus: Codable, Sendable, Equatable {
    case idle
    case running(startedAt: String?, phase: String?)
    case needsInput(approvalId: String?)
    case error(message: String?)
    case other(String)

    private enum CodingKeys: String, CodingKey {
        case kind, startedAt, phase, approvalId, message
    }

    public init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(),
           let label = try? single.decode(String.self) {
            self = Self.fromLabel(label)
            return
        }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "running":
            self = .running(
                startedAt: try c.decodeIfPresent(String.self, forKey: .startedAt),
                phase: try c.decodeIfPresent(String.self, forKey: .phase)
            )
        case "needs-input":
            self = .needsInput(approvalId: try c.decodeIfPresent(String.self, forKey: .approvalId))
        case "error":
            self = .error(message: try c.decodeIfPresent(String.self, forKey: .message))
        case "idle":
            self = .idle
        default:
            self = Self.fromLabel(kind)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .idle: try c.encode("idle", forKey: .kind)
        case .running(let startedAt, let phase):
            try c.encode("running", forKey: .kind)
            try c.encodeIfPresent(startedAt, forKey: .startedAt)
            try c.encodeIfPresent(phase, forKey: .phase)
        case .needsInput(let approvalId):
            try c.encode("needs-input", forKey: .kind)
            try c.encodeIfPresent(approvalId, forKey: .approvalId)
        case .error(let message):
            try c.encode("error", forKey: .kind)
            try c.encodeIfPresent(message, forKey: .message)
        case .other(let label):
            try c.encode(label, forKey: .kind)
        }
    }

    private static func fromLabel(_ label: String) -> CloudThreadStatus {
        switch label {
        case "idle", "completed", "settled": return .idle
        case "running", "working": return .running(startedAt: nil, phase: "working")
        case "needs-input", "needs_input", "waiting": return .needsInput(approvalId: nil)
        case "error", "failed": return .error(message: nil)
        default: return .other(label)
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

    public var threadStatus: ThreadStatus {
        switch self {
        case .idle: return .idle
        case .running(let startedAt, let phase):
            return .running(startedAt: startedAt ?? "", phase: phase ?? "working")
        case .needsInput(let approvalId): return .needsInput(approvalId: approvalId ?? "")
        case .error(let message): return .error(message: message ?? "Error")
        case .other: return .idle
        }
    }
}

public struct CloudThread: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let runtime: String
    public let modelSelection: ModelSelection
    public let cloudProjectId: String?
    public let projectName: String
    public let environmentId: String?
    public let environmentName: String?
    public let cwd: String?
    public let bindingVersion: Int
    public let createdAt: String
    public let updatedAt: String
    public let deletedAt: String?
    public let title: String
    public let branch: String?
    public let runtimeMode: String
    public let interactionMode: String
    public let status: CloudThreadStatus
    public let settledAt: String?
    public let activeSummary: String?
    public let agentId: String?
    public let pinnedAt: String?
    public let archivedAt: String?
    public let unreadAt: String?
    public let handoffs: [CloudJSONValue]

    public init(
        id: String,
        runtime: String = "local",
        modelSelection: ModelSelection,
        cloudProjectId: String? = nil,
        projectName: String,
        environmentId: String? = nil,
        environmentName: String? = nil,
        cwd: String? = nil,
        bindingVersion: Int = 1,
        createdAt: String,
        updatedAt: String,
        deletedAt: String? = nil,
        title: String,
        branch: String? = nil,
        runtimeMode: String = "full-access",
        interactionMode: String = "default",
        status: CloudThreadStatus = .idle,
        settledAt: String? = nil,
        activeSummary: String? = nil,
        agentId: String? = nil,
        pinnedAt: String? = nil,
        archivedAt: String? = nil,
        unreadAt: String? = nil,
        handoffs: [CloudJSONValue] = []
    ) {
        self.id = id
        self.runtime = runtime
        self.modelSelection = modelSelection
        self.cloudProjectId = cloudProjectId
        self.projectName = projectName
        self.environmentId = environmentId
        self.environmentName = environmentName
        self.cwd = cwd
        self.bindingVersion = bindingVersion
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.title = title
        self.branch = branch
        self.runtimeMode = runtimeMode
        self.interactionMode = interactionMode
        self.status = status
        self.settledAt = settledAt
        self.activeSummary = activeSummary
        self.agentId = agentId
        self.pinnedAt = pinnedAt
        self.archivedAt = archivedAt
        self.unreadAt = unreadAt
        self.handoffs = handoffs
    }

    public func withEnvironment(
        environmentId: String?,
        environmentName: String?,
        cwd: String?,
        bindingVersion: Int,
        updatedAt: String
    ) -> CloudThread {
        CloudThread(
            id: id, runtime: runtime, modelSelection: modelSelection, cloudProjectId: cloudProjectId,
            projectName: projectName, environmentId: environmentId, environmentName: environmentName,
            cwd: cwd, bindingVersion: bindingVersion, createdAt: createdAt, updatedAt: updatedAt,
            deletedAt: deletedAt, title: title, branch: branch, runtimeMode: runtimeMode,
            interactionMode: interactionMode, status: status, settledAt: settledAt,
            activeSummary: activeSummary, agentId: agentId, pinnedAt: pinnedAt,
            archivedAt: archivedAt, unreadAt: unreadAt, handoffs: handoffs
        )
    }
}

public struct CloudTurn: Codable, Sendable, Equatable, Identifiable {
    public let threadId: String
    public let turnId: String
    public let seq: Int
    public let userMessage: String
    public let assistantMessage: String
    public let finalReport: String?
    public let status: String
    public let errorMessage: String?
    public let modelSelection: ModelSelection
    public let usage: CloudJSONValue?
    public let costUsd: Double?
    public let createdAt: String
    public let completedAt: String?
    public let updatedAt: String

    public var id: String { turnId }

    public init(
        threadId: String,
        turnId: String,
        seq: Int,
        userMessage: String,
        assistantMessage: String,
        finalReport: String? = nil,
        status: String,
        errorMessage: String? = nil,
        modelSelection: ModelSelection,
        usage: CloudJSONValue? = nil,
        costUsd: Double? = nil,
        createdAt: String,
        completedAt: String? = nil,
        updatedAt: String
    ) {
        self.threadId = threadId
        self.turnId = turnId
        self.seq = seq
        self.userMessage = userMessage
        self.assistantMessage = assistantMessage
        self.finalReport = finalReport
        self.status = status
        self.errorMessage = errorMessage
        self.modelSelection = modelSelection
        self.usage = usage
        self.costUsd = costUsd
        self.createdAt = createdAt
        self.completedAt = completedAt
        self.updatedAt = updatedAt
    }
}

public struct CloudThreadsSnapshot: Codable, Sendable, Equatable {
    public let threads: [CloudThread]
    public let syncedAt: String

    public init(threads: [CloudThread], syncedAt: String) {
        self.threads = threads
        self.syncedAt = syncedAt
    }
}

public struct CloudThreadDetailResponse: Codable, Sendable, Equatable {
    public let thread: CloudThread
    public let turns: [CloudTurn]

    public init(thread: CloudThread, turns: [CloudTurn]) {
        self.thread = thread
        self.turns = turns
    }
}

public struct CloudGlobalAgentContext: Codable, Sendable, Equatable {
    public let content: String
    public let updatedAt: String?

    public init(content: String, updatedAt: String? = nil) {
        self.content = content
        self.updatedAt = updatedAt
    }
}

