import Foundation

public struct BotAvatar: Codable, Sendable, Equatable {
    public let shape: String
    public let color: String

    public init(shape: String = "orb", color: String = "teal") {
        self.shape = shape
        self.color = color
    }
}

public struct AgentItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let role: String?
    public let purpose: String?
    public let lastSummary: String?
    public let useGlobalContext: Bool?
    public let threadId: String?
    public let projectId: String?
    public let projectName: String?
    public internal(set) var status: String?
    public let avatar: BotAvatar?
    public let pinned: Bool?
    public internal(set) var activeDelegationCount: Int?
    public internal(set) var needsAttention: Bool?
    public internal(set) var activeWorkers: Int?
    public internal(set) var environment: EnvironmentBinding?
    public let updatedAt: String?

    private enum ServerKeys: CodingKey { case primaryThreadId }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        let server = try decoder.container(keyedBy: ServerKeys.self)
        id = try values.decode(String.self, forKey: .id)
        name = try values.decode(String.self, forKey: .name)
        role = try values.decodeIfPresent(String.self, forKey: .role)
        purpose = try values.decodeIfPresent(String.self, forKey: .purpose)
        lastSummary = try values.decodeIfPresent(String.self, forKey: .lastSummary)
        useGlobalContext = try values.decodeIfPresent(Bool.self, forKey: .useGlobalContext)
        threadId = try values.decodeIfPresent(String.self, forKey: .threadId)
            ?? server.decodeIfPresent(String.self, forKey: .primaryThreadId)
        projectId = try values.decodeIfPresent(String.self, forKey: .projectId)
        projectName = try values.decodeIfPresent(String.self, forKey: .projectName)
        status = try values.decodeIfPresent(String.self, forKey: .status)
        avatar = try values.decodeIfPresent(BotAvatar.self, forKey: .avatar)
        pinned = try values.decodeIfPresent(Bool.self, forKey: .pinned)
        activeDelegationCount = try values.decodeIfPresent(Int.self, forKey: .activeDelegationCount)
        needsAttention = try values.decodeIfPresent(Bool.self, forKey: .needsAttention)
        activeWorkers = try values.decodeIfPresent(Int.self, forKey: .activeWorkers)
        environment = try values.decodeIfPresent(EnvironmentBinding.self, forKey: .environment)
        updatedAt = try values.decodeIfPresent(String.self, forKey: .updatedAt)
    }

    public init(
        id: String,
        name: String,
        role: String? = nil,
        purpose: String? = nil,
        lastSummary: String? = nil,
        useGlobalContext: Bool? = nil,
        threadId: String? = nil,
        projectId: String? = nil,
        projectName: String? = nil,
        status: String? = nil,
        avatar: BotAvatar? = nil,
        pinned: Bool? = nil,
        activeDelegationCount: Int? = nil,
        needsAttention: Bool? = nil,
        activeWorkers: Int? = nil,
        environment: EnvironmentBinding? = nil,
        updatedAt: String? = nil
    ) {
        self.id = id
        self.name = name
        self.role = role
        self.purpose = purpose
        self.lastSummary = lastSummary
        self.useGlobalContext = useGlobalContext
        self.threadId = threadId
        self.projectId = projectId
        self.projectName = projectName
        self.status = status
        self.avatar = avatar
        self.pinned = pinned
        self.activeDelegationCount = activeDelegationCount
        self.needsAttention = needsAttention
        self.activeWorkers = activeWorkers
        self.environment = environment
        self.updatedAt = updatedAt
    }
}

public struct AgentIssue: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let agentId: String?
    public let key: String?
    public let description: String?
    public let assignedThreadId: String?
    public let title: String
    public let status: String
    public let priority: String?
    public let updatedAt: String?

    private enum ServerKeys: CodingKey { case state }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        agentId = try values.decodeIfPresent(String.self, forKey: .agentId)
        key = try values.decodeIfPresent(String.self, forKey: .key)
        description = try values.decodeIfPresent(String.self, forKey: .description)
        assignedThreadId = try values.decodeIfPresent(String.self, forKey: .assignedThreadId)
        title = try values.decode(String.self, forKey: .title)
        status = try values.decodeIfPresent(String.self, forKey: .status)
            ?? decoder.container(keyedBy: ServerKeys.self).decode(String.self, forKey: .state)
        priority = try values.decodeIfPresent(String.self, forKey: .priority)
        updatedAt = try values.decodeIfPresent(String.self, forKey: .updatedAt)
    }

    public init(
        id: String,
        agentId: String? = nil,
        key: String? = nil,
        description: String? = nil,
        assignedThreadId: String? = nil,
        title: String,
        status: String,
        priority: String? = nil,
        updatedAt: String? = nil
    ) {
        self.id = id
        self.agentId = agentId
        self.key = key
        self.description = description
        self.assignedThreadId = assignedThreadId
        self.title = title
        self.status = status
        self.priority = priority
        self.updatedAt = updatedAt
    }
}

public struct LiveActivity: Codable, Sendable, Equatable {
    public let kind: String
    public let since: String?
    public let phrase: String?
    public let note: String?
    public let approvalId: String?
    public let outcome: String?
    public let workedMs: Double?

    public init(
        kind: String,
        since: String? = nil,
        phrase: String? = nil,
        note: String? = nil,
        approvalId: String? = nil,
        outcome: String? = nil,
        workedMs: Double? = nil
    ) {
        self.kind = kind
        self.since = since
        self.phrase = phrase
        self.note = note
        self.approvalId = approvalId
        self.outcome = outcome
        self.workedMs = workedMs
    }
}

public struct ThreadLive: Codable, Sendable, Equatable {
    public let threadId: String
    public let turnStartedAt: String?
    public let roundStartedAt: String?
    public let activity: LiveActivity

    public init(
        threadId: String,
        turnStartedAt: String? = nil,
        roundStartedAt: String? = nil,
        activity: LiveActivity
    ) {
        self.threadId = threadId
        self.turnStartedAt = turnStartedAt
        self.roundStartedAt = roundStartedAt
        self.activity = activity
    }

    public var isActive: Bool { activity.kind != "settled" }
}

public struct WorkspaceSnapshot: Codable, Sendable, Equatable {
    public let projects: [Project]
    public let threads: [ThreadItem]
    public let providers: [ProviderSnapshot]
    public let agents: [AgentItem]
    public let issues: [AgentIssue]?
    public let skills: [ScuttleSkill]?
    public let skillSettings: SkillSettings?
    public let modelTiers: ScopedModelTierConfigs?
    public let live: [ThreadLive]?
    public let globalAgentContext: CloudGlobalAgentContext?
    public let delegations: [AgentDelegationItem]?
    public let delegationQuestions: [AgentDelegationQuestionItem]?

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        projects = try c.decode(LossyArray<Project>.self, forKey: .projects).elements
        threads = try c.decode(LossyArray<ThreadItem>.self, forKey: .threads).elements
        providers = try c.decode(LossyArray<ProviderSnapshot>.self, forKey: .providers).elements
        agents = try c.decode(LossyArray<AgentItem>.self, forKey: .agents).elements
        issues = try? c.decodeIfPresent(LossyArray<AgentIssue>.self, forKey: .issues)?.elements
        skills = try? c.decodeIfPresent(LossyArray<ScuttleSkill>.self, forKey: .skills)?.elements
        skillSettings = try? c.decodeIfPresent(SkillSettings.self, forKey: .skillSettings)
        modelTiers = try? c.decodeIfPresent(ScopedModelTierConfigs.self, forKey: .modelTiers)
        live = try? c.decodeIfPresent(LossyArray<ThreadLive>.self, forKey: .live)?.elements
        globalAgentContext = try? c.decodeIfPresent(CloudGlobalAgentContext.self, forKey: .globalAgentContext)
        delegations = try? c.decodeIfPresent(LossyArray<AgentDelegationItem>.self, forKey: .delegations)?.elements
        delegationQuestions = try? c.decodeIfPresent(
            LossyArray<AgentDelegationQuestionItem>.self, forKey: .delegationQuestions)?.elements
    }

    public init(
        projects: [Project] = [],
        threads: [ThreadItem] = [],
        providers: [ProviderSnapshot] = [],
        agents: [AgentItem] = [],
        issues: [AgentIssue]? = [],
        skills: [ScuttleSkill]? = nil,
        skillSettings: SkillSettings? = nil,
        modelTiers: ScopedModelTierConfigs? = nil,
        live: [ThreadLive]? = [],
        globalAgentContext: CloudGlobalAgentContext? = nil,
        delegations: [AgentDelegationItem]? = nil,
        delegationQuestions: [AgentDelegationQuestionItem]? = nil
    ) {
        self.projects = projects
        self.threads = threads
        self.providers = providers
        self.agents = agents
        self.issues = issues
        self.skills = skills
        self.skillSettings = skillSettings
        self.modelTiers = modelTiers
        self.live = live
        self.globalAgentContext = globalAgentContext
        self.delegations = delegations
        self.delegationQuestions = delegationQuestions
    }
}

private struct LossyArray<Element: Decodable>: Decodable {
    let elements: [Element]

    private struct AnyDecodable: Decodable {}

    init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        var result: [Element] = []
        while !container.isAtEnd {
            if let value = try? container.decode(Element.self) {
                result.append(value)
            } else {
                _ = try? container.decode(AnyDecodable.self)
            }
        }
        elements = result
    }
}
