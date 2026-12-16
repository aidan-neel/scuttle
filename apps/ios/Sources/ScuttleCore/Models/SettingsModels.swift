import Foundation

public struct ProviderConfigPatch: Encodable, Sendable {
    public var name: String?
    public var enabled: Bool?
    public var binaryPath: String?
    public var launchArgs: String?
    public var defaultModel: String?
    public var defaultEffort: String?
    public var authMethod: String?

    public init(
        name: String? = nil,
        enabled: Bool? = nil,
        binaryPath: String? = nil,
        launchArgs: String? = nil,
        defaultModel: String? = nil,
        defaultEffort: String? = nil,
        authMethod: String? = nil
    ) {
        self.name = name
        self.enabled = enabled
        self.binaryPath = binaryPath
        self.launchArgs = launchArgs
        self.defaultModel = defaultModel
        self.defaultEffort = defaultEffort
        self.authMethod = authMethod
    }
}

public struct CreateProviderInstancePayload: Encodable, Sendable {
    public let kind: String
    public let name: String
    public let binaryPath: String?
    public let launchArgs: String?
    public let authMethod: String?

    public init(
        kind: String,
        name: String,
        binaryPath: String? = nil,
        launchArgs: String? = nil,
        authMethod: String? = nil
    ) {
        self.kind = kind
        self.name = name
        self.binaryPath = binaryPath
        self.launchArgs = launchArgs
        self.authMethod = authMethod
    }
}

public struct AcpRegistryAgentSummary: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let version: String
    public let description: String
    public let distributions: [String]
    public let installed: Bool
    public let installedInstanceId: String?
}

public struct ProviderApiKeySpec: Codable, Sendable, Equatable {
    public let label: String
    public let placeholder: String
    public let docsUrl: String
}

public struct ProviderLoginMethod: Codable, Sendable, Equatable {
    public let kind: String
    public let command: String?
}

public struct ProviderAuthCapabilities: Codable, Sendable, Equatable {
    public let login: ProviderLoginMethod
    public let apiKey: ProviderApiKeySpec?
    public let signOut: Bool
    public let installCommand: String?
}

public struct ProviderAuthStatus: Codable, Sendable, Equatable {
    public let kind: String
    public let method: String?
    public let account: String?
    public let message: String?
}

public struct ProviderApiKeySummary: Codable, Sendable, Equatable {
    public let masked: String
    public let savedAt: String
}

public struct ProviderLoginState: Codable, Sendable, Equatable {
    public let kind: String
    public let url: String?
    public let code: String?
    public let acceptsCode: Bool?
    public let message: String?
    public let reason: String?
}

public struct ProviderLoginSession: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let providerId: String
    public let startedAt: String
    public let expiresAt: String
    public let state: ProviderLoginState
}

public struct ProviderAuthInfo: Codable, Sendable, Equatable, Identifiable {
    public let providerId: String
    public let capabilities: ProviderAuthCapabilities
    public let status: ProviderAuthStatus
    public let apiKey: ProviderApiKeySummary?
    public let login: ProviderLoginSession?

    public var id: String { providerId }
}

public struct SaveProviderApiKeyResponse: Codable, Sendable, Equatable {
    public let kind: String
    public let info: ProviderAuthInfo?
    public let message: String?
}

public struct ScuttleSkill: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let command: String
    public let name: String
    public let description: String
    public let path: String
    public let source: String
    public let hidden: Bool
}

public struct SkillSettings: Codable, Sendable, Equatable {
    public let enabled: Bool
    public let optInPromptResolved: Bool
}

public struct ModelTierConfig: Codable, Sendable, Equatable {
    public var budget: String?
    public var medium: ModelSelection?
    public var high: ModelSelection?
    public var ultra: ModelSelection?
    public var coding: ModelSelection?
    public var debugging: ModelSelection?
    public var kernel: ModelSelection?
    public var ml: ModelSelection?
    public var nano: ModelSelection?
    public var small: ModelSelection?
    public var large: ModelSelection?
    public var xlarge: ModelSelection?
    public var max: ModelSelection?
    public var design: ModelSelection?
    public var panel: [ModelSelection]?
    public var council: [ModelSelection]?

    public init(
        budget: String? = nil,
        medium: ModelSelection? = nil,
        high: ModelSelection? = nil,
        ultra: ModelSelection? = nil,
        coding: ModelSelection? = nil,
        debugging: ModelSelection? = nil,
        kernel: ModelSelection? = nil,
        ml: ModelSelection? = nil,
        nano: ModelSelection? = nil,
        small: ModelSelection? = nil,
        large: ModelSelection? = nil,
        xlarge: ModelSelection? = nil,
        max: ModelSelection? = nil,
        design: ModelSelection? = nil,
        panel: [ModelSelection]? = nil,
        council: [ModelSelection]? = nil
    ) {
        self.budget = budget
        self.medium = medium
        self.high = high
        self.ultra = ultra
        self.coding = coding
        self.debugging = debugging
        self.kernel = kernel
        self.ml = ml
        self.nano = nano
        self.small = small
        self.large = large
        self.xlarge = xlarge
        self.max = max
        self.design = design
        self.panel = panel
        self.council = council
    }
}

public struct GlobalModelStackSyncSnapshot: Codable, Sendable, Equatable {
    public let enabled: Bool
    public let global: ModelTierConfig
    public let updatedAt: String?

    public init(enabled: Bool, global: ModelTierConfig, updatedAt: String?) {
        self.enabled = enabled
        self.global = global
        self.updatedAt = updatedAt
    }
}

public struct ScopedModelTierConfigs: Codable, Sendable, Equatable {
    public var global: ModelTierConfig
    public var projects: [String: ModelTierConfig]
    public var agents: [String: ModelTierConfig]
    public var enabled: Bool

    public init(
        global: ModelTierConfig = ModelTierConfig(),
        projects: [String: ModelTierConfig] = [:],
        agents: [String: ModelTierConfig] = [:],
        enabled: Bool = false
    ) {
        self.global = global
        self.projects = projects
        self.agents = agents
        self.enabled = enabled
    }
}

public struct DirectoryEntry: Codable, Sendable, Equatable, Identifiable {
    public let name: String
    public let path: String
    public let isGitRepo: Bool
    public let kind: String?

    public var id: String { path }
}

public struct DirectoryListing: Codable, Sendable, Equatable {
    public let path: String
    public let parentPath: String?
    public let entries: [DirectoryEntry]
}

public struct ExternalMcpServer: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let transport: String
    public let command: String?
    public let args: [String]
    public let env: [String: String]
    public let url: String?
    public let headers: [String: String]
    public let enabled: Bool
    public let scope: String
    public let projectId: String?
    public let createdAt: String
    public let updatedAt: String
}

public struct CreateExternalMcpServerPayload: Encodable, Sendable {
    public let name: String
    public let transport: String
    public let command: String?
    public let args: [String]?
    public let url: String?
    public let enabled: Bool

    public init(
        name: String,
        transport: String,
        command: String? = nil,
        args: [String]? = nil,
        url: String? = nil,
        enabled: Bool = true
    ) {
        self.name = name
        self.transport = transport
        self.command = command
        self.args = args
        self.url = url
        self.enabled = enabled
    }
}

public struct TestExternalMcpServerResult: Codable, Sendable, Equatable {
    public let ok: Bool
    public let serverName: String?
    public let toolCount: Int
    public let tools: [String]
    public let latencyMs: Double
    public let error: String?
}

public struct ScheduledTask: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let projectId: String
    public let threadId: String?
    public let name: String
    public let prompt: String
    public let cronExpression: String?
    public let runAt: String?
    public let timezone: String
    public let enabled: Bool
    public let exactTiming: Bool
    public let runCount: Int
    public let nextRunAt: String?
    public let lastRunAt: String?
    public let lastStatus: String?
    public let lastError: String?
    public let runtime: String
    public let branch: String?
    public let modelSelection: ModelSelection?
}

public struct CreateScheduledTaskPayload: Encodable, Sendable {
    public let projectId: String
    public let name: String
    public let prompt: String
    public let cronExpression: String
    public let timezone: String
    public let enabled: Bool
    public let modelSelection: ModelSelection?

    public init(
        projectId: String,
        name: String,
        prompt: String,
        cronExpression: String,
        timezone: String = TimeZone.current.identifier,
        enabled: Bool = true,
        modelSelection: ModelSelection? = nil
    ) {
        self.projectId = projectId
        self.name = name
        self.prompt = prompt
        self.cronExpression = cronExpression
        self.timezone = timezone
        self.enabled = enabled
        self.modelSelection = modelSelection
    }
}

public struct UsageTotals: Codable, Sendable, Equatable {
    public let processedTokens: Double
    public let inputTokens: Double
    public let outputTokens: Double
    public let cacheReadTokens: Double
    public let cacheWriteTokens: Double
    public let costUsd: Double
    public let cacheSavingsUsd: Double
}

public struct UsageProviderSummary: Codable, Sendable, Equatable, Identifiable {
    public let providerKind: String
    public let sessions: Int
    public let processedTokens: Double
    public let costUsd: Double
    public let share: Double

    public var id: String { providerKind }
}

public struct UsageModelSummary: Codable, Sendable, Equatable, Identifiable {
    public let providerKind: String
    public let model: String
    public let sessions: Int
    public let processedTokens: Double
    public let costUsd: Double
    public let share: Double

    public var id: String { "\(providerKind)/\(model)" }
}

public struct UsageTimePointProvider: Codable, Sendable, Equatable, Identifiable {
    public let providerKind: String
    public let processedTokens: Double
    public let costUsd: Double?

    public var id: String { providerKind }
}

public struct UsageTimePoint: Codable, Sendable, Equatable, Identifiable {
    public let timestamp: String?
    public let bucket: String?
    public let sessions: Int?
    public let label: String
    public let processedTokens: Double
    public let costUsd: Double?
    public let byProvider: [UsageTimePointProvider]?

    public var id: String { bucket ?? timestamp ?? label }
}

public struct UsageReport: Codable, Sendable, Equatable {
    public let range: String
    public let provider: String
    public let sessions: Int
    public let totals: UsageTotals
    public let providers: [UsageProviderSummary]
    public let models: [UsageModelSummary]
    public let series: [UsageTimePoint]?
    public let generatedAt: String
}

public struct UsageLimitWindow: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let label: String
    public let usedPercent: Double
    public let remainingPercent: Double
    public let resetsAt: String?
    public let status: String
}

public struct ProviderUsageLimitSnapshot: Codable, Sendable, Equatable, Identifiable {
    public let providerId: String
    public let providerKind: String
    public let providerName: String
    public let status: String
    public let source: String
    public let windows: [UsageLimitWindow]
    public let message: String?
    public let updatedAt: String

    public var id: String { providerId }
}

public struct UsageLimitsReport: Codable, Sendable, Equatable {
    public let providers: [ProviderUsageLimitSnapshot]
    public let generatedAt: String
}

public struct CreateAgentPayload: Encodable, Sendable {
    public let projectId: String?
    public let name: String
    public let avatar: BotAvatar?
    public let purpose: String?
    public let modelSelection: ModelSelection?
    public let instructionsMd: String?
    public let useGlobalContext: Bool?
    public let startOnboarding: Bool?

    public init(
        projectId: String? = nil,
        name: String,
        avatar: BotAvatar? = nil,
        purpose: String? = nil,
        modelSelection: ModelSelection? = nil,
        instructionsMd: String? = nil,
        useGlobalContext: Bool? = nil,
        startOnboarding: Bool? = nil
    ) {
        self.projectId = projectId
        self.name = name
        self.avatar = avatar
        self.purpose = purpose
        self.modelSelection = modelSelection
        self.instructionsMd = instructionsMd
        self.useGlobalContext = useGlobalContext
        self.startOnboarding = startOnboarding
    }
}
