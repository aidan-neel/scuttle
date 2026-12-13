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
    case environmentHandoff(EnvironmentHandoff)
    case ignored
}

private struct EventEnvelope: Decodable {
    let kind: String
}

private struct ThreadUpsertedPayload: Decodable { let thread: ThreadItem }
private struct ThreadDeletedPayload: Decodable { let threadId: String }
private struct TurnUpsertedPayload: Decodable { let turn: ThreadTurn }
private struct TurnActivityPayload: Decodable { let activity: ActivityItem }
private struct ThreadLivePayload: Decodable { let live: ThreadLive }
private struct ApprovalUpdatedPayload: Decodable { let approval: PendingApproval }
private struct ProjectUpsertedPayload: Decodable { let project: Project }
private struct ProjectDeletedPayload: Decodable { let projectId: String }
private struct AgentUpsertedPayload: Decodable { let agent: AgentItem }
private struct AgentDeletedPayload: Decodable { let agentId: String }
private struct IssueUpsertedPayload: Decodable { let issue: AgentIssue }
private struct IssueDeletedPayload: Decodable { let issueId: String }
private struct ProviderUpdatedPayload: Decodable { let provider: ProviderSnapshot }
private struct EnvironmentHandoffPayload: Decodable { let handoff: EnvironmentHandoff }

public enum PushEventDecoder {
    private static let decoder = JSONDecoder()

    public static func decode(_ data: Data) -> ServerPushEvent {
        guard let envelope = try? decoder.decode(EventEnvelope.self, from: data) else {
            return .ignored
        }

        switch envelope.kind {
        case "turn.delta":
            guard let delta = try? decoder.decode(TurnDeltaEvent.self, from: data) else {
                return .ignored
            }
            return .turnDelta(delta)
        case "thread.upserted":
            guard let payload = try? decoder.decode(ThreadUpsertedPayload.self, from: data) else {
                return .ignored
            }
            return .threadUpserted(payload.thread)
        case "thread.deleted":
            guard let payload = try? decoder.decode(ThreadDeletedPayload.self, from: data) else {
                return .ignored
            }
            return .threadDeleted(payload.threadId)
        case "turn.upserted":
            guard let payload = try? decoder.decode(TurnUpsertedPayload.self, from: data) else {
                return .ignored
            }
            return .turnUpserted(payload.turn)
        case "turn.activity":
            guard let payload = try? decoder.decode(TurnActivityPayload.self, from: data) else {
                return .ignored
            }
            return .turnActivity(payload.activity)
        case "thread.live":
            guard let payload = try? decoder.decode(ThreadLivePayload.self, from: data) else {
                return .ignored
            }
            return .threadLive(payload.live)
        case "approval.updated":
            guard let payload = try? decoder.decode(ApprovalUpdatedPayload.self, from: data) else {
                return .ignored
            }
            return .approvalUpdated(payload.approval)
        case "project.upserted":
            guard let payload = try? decoder.decode(ProjectUpsertedPayload.self, from: data) else {
                return .ignored
            }
            return .projectUpserted(payload.project)
        case "project.deleted":
            guard let payload = try? decoder.decode(ProjectDeletedPayload.self, from: data) else {
                return .ignored
            }
            return .projectDeleted(payload.projectId)
        case "agent.upserted":
            guard let payload = try? decoder.decode(AgentUpsertedPayload.self, from: data) else {
                return .ignored
            }
            return .agentUpserted(payload.agent)
        case "agent.deleted":
            guard let payload = try? decoder.decode(AgentDeletedPayload.self, from: data) else {
                return .ignored
            }
            return .agentDeleted(payload.agentId)
        case "agent.issue.upserted":
            guard let payload = try? decoder.decode(IssueUpsertedPayload.self, from: data) else {
                return .ignored
            }
            return .issueUpserted(payload.issue)
        case "agent.issue.deleted":
            guard let payload = try? decoder.decode(IssueDeletedPayload.self, from: data) else {
                return .ignored
            }
            return .issueDeleted(payload.issueId)
        case "provider.updated":
            guard let payload = try? decoder.decode(ProviderUpdatedPayload.self, from: data) else {
                return .ignored
            }
            return .providerUpdated(payload.provider)
        case "thread.environmentHandoff":
            guard let payload = try? decoder.decode(EnvironmentHandoffPayload.self, from: data) else {
                return .ignored
            }
            return .environmentHandoff(payload.handoff)
        default:
            return .ignored
        }
    }
}
