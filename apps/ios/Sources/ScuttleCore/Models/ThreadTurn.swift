import Foundation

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
    public let assistantAttachments: [AssistantAttachment]?
    public let assistantMessage: String
    public let userNote: String?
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
        assistantAttachments: [AssistantAttachment]? = nil,
        assistantMessage: String = "",
        userNote: String? = nil,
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
        self.assistantAttachments = assistantAttachments
        self.assistantMessage = assistantMessage
        self.userNote = userNote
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

    /// The requests still waiting on the user. A question outlives its turn, a permission does not.
    public func openApprovals(isLatest: Bool) -> [PendingApproval] {
        approvals.filter { approval in
            approval.isPending && (approval.kind == "question" || (isLatest && status == "running"))
        }
    }
}
