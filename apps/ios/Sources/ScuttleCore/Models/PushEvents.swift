import Foundation

public struct TurnDeltaEvent: Codable, Sendable, Equatable {
    public let kind: String
    public let threadId: String
    public let turnId: String
    public let channel: String
    public let delta: String
    public let offset: Int?

    public init(
        threadId: String,
        turnId: String,
        channel: String,
        delta: String,
        offset: Int? = nil
    ) {
        self.kind = "turn.delta"
        self.threadId = threadId
        self.turnId = turnId
        self.channel = channel
        self.delta = delta
        self.offset = offset
    }
}

public enum ServerPushEvent: Sendable, Equatable {
    case turnDelta(TurnDeltaEvent)
    case threadUpserted(ThreadItem)
    case threadDeleted(String)
    case turnUpserted(ThreadTurn)
    case queueUpdated(threadId: String, turns: [QueuedTurn])
    case turnActivity(ActivityItem)
    case threadLive(ThreadLive)
    case approvalUpdated(PendingApproval)
    case projectUpserted(Project)
    case projectDeleted(String)
    case agentUpserted(AgentItem)
    case agentDeleted(String)
    case issueUpserted(AgentIssue)
    case issueDeleted(String)
    case providerUpdated(ProviderSnapshot)
    case modelTiersUpdated(ScopedModelTierConfigs)
    case environmentHandoff(EnvironmentHandoff)
    case delegationUpserted(AgentDelegationItem)
    case delegationQuestionUpserted(AgentDelegationQuestionItem)
    case globalAgentContextUpdated(CloudGlobalAgentContext)
    case ignored
}

private struct DecodedPushEvent: Decodable {
    let event: ServerPushEvent

    private enum CodingKeys: String, CodingKey {
        case kind
        case thread
        case threadId
        case turnId
        case queuedTurns
        case channel
        case delta
        case offset
        case turn
        case activity
        case live
        case approval
        case project
        case projectId
        case agent
        case agentId
        case issue
        case issueId
        case provider
        case modelTiers
        case handoff
        case delegation
        case question
        case context
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "turn.delta":
            let delta = TurnDeltaEvent(
                threadId: try c.decode(String.self, forKey: .threadId),
                turnId: try c.decode(String.self, forKey: .turnId),
                channel: try c.decode(String.self, forKey: .channel),
                delta: try c.decode(String.self, forKey: .delta),
                offset: try c.decodeIfPresent(Int.self, forKey: .offset)
            )
            event = .turnDelta(delta)
        case "thread.upserted":
            event = .threadUpserted(try c.decode(ThreadItem.self, forKey: .thread))
        case "thread.deleted":
            event = .threadDeleted(try c.decode(String.self, forKey: .threadId))
        case "queue.updated":
            event = .queueUpdated(
                threadId: try c.decode(String.self, forKey: .threadId),
                turns: try c.decode([QueuedTurn].self, forKey: .queuedTurns))
        case "turn.upserted":
            event = .turnUpserted(try c.decode(ThreadTurn.self, forKey: .turn))
        case "turn.activity":
            event = .turnActivity(try c.decode(ActivityItem.self, forKey: .activity))
        case "thread.live":
            event = .threadLive(try c.decode(ThreadLive.self, forKey: .live))
        case "approval.updated":
            event = .approvalUpdated(try c.decode(PendingApproval.self, forKey: .approval))
        case "project.upserted":
            event = .projectUpserted(try c.decode(Project.self, forKey: .project))
        case "project.deleted":
            event = .projectDeleted(try c.decode(String.self, forKey: .projectId))
        case "agent.upserted":
            event = .agentUpserted(try c.decode(AgentItem.self, forKey: .agent))
        case "agent.deleted":
            event = .agentDeleted(try c.decode(String.self, forKey: .agentId))
        case "agent.issue.upserted":
            event = .issueUpserted(try c.decode(AgentIssue.self, forKey: .issue))
        case "agent.issue.deleted":
            event = .issueDeleted(try c.decode(String.self, forKey: .issueId))
        case "provider.updated":
            event = .providerUpdated(try c.decode(ProviderSnapshot.self, forKey: .provider))
        case "modelTiers.updated":
            event = .modelTiersUpdated(try c.decode(ScopedModelTierConfigs.self, forKey: .modelTiers))
        case "thread.environmentHandoff":
            event = .environmentHandoff(try c.decode(EnvironmentHandoff.self, forKey: .handoff))
        case "agent.delegation.upserted":
            event = .delegationUpserted(try c.decode(AgentDelegationItem.self, forKey: .delegation))
        case "agent.delegation.question.upserted":
            event = .delegationQuestionUpserted(
                try c.decode(AgentDelegationQuestionItem.self, forKey: .question))
        case "globalAgentContext.updated":
            event = .globalAgentContextUpdated(try c.decode(CloudGlobalAgentContext.self, forKey: .context))
        default:
            event = .ignored
        }
    }
}

public enum PushEventDecoder {
    private static let decoder = JSONDecoder()

    public static func decode(_ data: Data) -> ServerPushEvent {
        (try? decoder.decode(DecodedPushEvent.self, from: data))?.event ?? .ignored
    }
}
