import Foundation

public enum CloudJSONValue: Codable, Sendable, Equatable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null
    case array([CloudJSONValue])
    case object([String: CloudJSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([CloudJSONValue].self) {
            self = .array(value)
        } else if let value = try? container.decode([String: CloudJSONValue].self) {
            self = .object(value)
        } else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported cloud JSON value.")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .null: try container.encodeNil()
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }
}

public struct CloudAgentMemory: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let content: String
    public let pinned: Bool
    public let createdAt: String
    public let updatedAt: String
    public let deletedAt: String?

    public init(
        id: String,
        kind: String,
        content: String,
        pinned: Bool,
        createdAt: String,
        updatedAt: String,
        deletedAt: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.content = content
        self.pinned = pinned
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
    }
}

public struct CloudAgentIssue: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let key: String
    public let title: String
    public let description: String
    public let state: String
    public let priority: String
    public let updatedAt: String
    public let deletedAt: String?

    private enum CodingKeys: String, CodingKey {
        case id, key, title, description, state, priority, updatedAt, deletedAt
    }

    public init(
        id: String,
        key: String,
        title: String,
        description: String,
        state: String,
        priority: String,
        updatedAt: String,
        deletedAt: String? = nil
    ) {
        self.id = id
        self.key = key
        self.title = title
        self.description = description
        self.state = state
        self.priority = priority
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        key = try c.decode(String.self, forKey: .key)
        title = try c.decode(String.self, forKey: .title)
        description = try c.decode(String.self, forKey: .description)
        state = try c.decode(String.self, forKey: .state)
        if let value = try? c.decode(String.self, forKey: .priority) {
            priority = value
        } else if let value = try? c.decode(Int.self, forKey: .priority) {
            priority = String(value)
        } else {
            priority = ""
        }
        updatedAt = try c.decode(String.self, forKey: .updatedAt)
        deletedAt = try c.decodeIfPresent(String.self, forKey: .deletedAt)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(key, forKey: .key)
        try c.encode(title, forKey: .title)
        try c.encode(description, forKey: .description)
        try c.encode(state, forKey: .state)
        try c.encode(priority, forKey: .priority)
        try c.encode(updatedAt, forKey: .updatedAt)
        try c.encodeIfPresent(deletedAt, forKey: .deletedAt)
    }
}

public struct CloudAgentScratchpad: Codable, Sendable, Equatable {
    public let content: String
    public let updatedAt: String

    public init(content: String, updatedAt: String) {
        self.content = content
        self.updatedAt = updatedAt
    }
}

public struct CloudAgent: Codable, Sendable, Equatable, Identifiable {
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
    public let name: String
    public let identiconStyle: String?
    public let purpose: String
    public let instructionsMd: String
    public let modelStack: CloudJSONValue
    public let useGlobalContext: Bool
    public let checkInIntervalMinutes: Int?
    public let lastCheckInAt: String?
    public let lastSummary: String?
    public let pinned: Bool
    public let needsAttention: Bool
    public let primaryThreadId: String
    public let scratchpad: CloudAgentScratchpad?
    public let memories: [CloudAgentMemory]
    public let issues: [CloudAgentIssue]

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
        name: String,
        identiconStyle: String? = nil,
        purpose: String = "",
        instructionsMd: String = "",
        modelStack: CloudJSONValue = .object([:]),
        useGlobalContext: Bool = false,
        checkInIntervalMinutes: Int? = nil,
        lastCheckInAt: String? = nil,
        lastSummary: String? = nil,
        pinned: Bool = false,
        needsAttention: Bool = false,
        primaryThreadId: String,
        scratchpad: CloudAgentScratchpad? = nil,
        memories: [CloudAgentMemory] = [],
        issues: [CloudAgentIssue] = []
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
        self.name = name
        self.identiconStyle = identiconStyle
        self.purpose = purpose
        self.instructionsMd = instructionsMd
        self.modelStack = modelStack
        self.useGlobalContext = useGlobalContext
        self.checkInIntervalMinutes = checkInIntervalMinutes
        self.lastCheckInAt = lastCheckInAt
        self.lastSummary = lastSummary
        self.pinned = pinned
        self.needsAttention = needsAttention
        self.primaryThreadId = primaryThreadId
        self.scratchpad = scratchpad
        self.memories = memories
        self.issues = issues
    }

    public func withEnvironment(
        environmentId: String?,
        environmentName: String?,
        cwd: String?,
        bindingVersion: Int,
        updatedAt: String
    ) -> CloudAgent {
        CloudAgent(
            id: id, runtime: runtime, modelSelection: modelSelection, cloudProjectId: cloudProjectId,
            projectName: projectName, environmentId: environmentId, environmentName: environmentName,
            cwd: cwd, bindingVersion: bindingVersion, createdAt: createdAt, updatedAt: updatedAt,
            deletedAt: deletedAt, name: name, identiconStyle: identiconStyle, purpose: purpose,
            instructionsMd: instructionsMd, modelStack: modelStack, useGlobalContext: useGlobalContext,
            checkInIntervalMinutes: checkInIntervalMinutes, lastCheckInAt: lastCheckInAt,
            lastSummary: lastSummary, pinned: pinned, needsAttention: needsAttention,
            primaryThreadId: primaryThreadId, scratchpad: scratchpad, memories: memories, issues: issues
        )
    }
}

public struct CloudAgentsSnapshot: Codable, Sendable, Equatable {
    public let agents: [CloudAgent]
    public let syncedAt: String

    public init(agents: [CloudAgent], syncedAt: String) {
        self.agents = agents
        self.syncedAt = syncedAt
    }
}

public struct SwapCloudEnvironmentPayload: Codable, Sendable {
    public let targetEnvironmentId: String?
    public let targetEnvironmentName: String?
    public let targetCwd: String?
    public let expectedBindingVersion: Int?

    public init(
        targetEnvironmentId: String?,
        targetEnvironmentName: String? = nil,
        targetCwd: String? = nil,
        expectedBindingVersion: Int? = nil
    ) {
        self.targetEnvironmentId = targetEnvironmentId
        self.targetEnvironmentName = targetEnvironmentName
        self.targetCwd = targetCwd
        self.expectedBindingVersion = expectedBindingVersion
    }

    private enum CodingKeys: String, CodingKey {
        case targetEnvironmentId, targetEnvironmentName, targetCwd, expectedBindingVersion
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if let targetEnvironmentId {
            try c.encode(targetEnvironmentId, forKey: .targetEnvironmentId)
        } else {
            try c.encodeNil(forKey: .targetEnvironmentId)
        }
        try c.encodeIfPresent(targetEnvironmentName, forKey: .targetEnvironmentName)
        try c.encodeIfPresent(targetCwd, forKey: .targetCwd)
        try c.encodeIfPresent(expectedBindingVersion, forKey: .expectedBindingVersion)
    }
}

