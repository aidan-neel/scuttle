import Foundation

public struct PendingThreadRoute: Sendable, Equatable, Identifiable {
    public let id: UUID
    public let environmentId: String?
    public let threadId: String

    public init(id: UUID = UUID(), environmentId: String?, threadId: String) {
        self.id = id
        self.environmentId = environmentId
        self.threadId = threadId
    }
}

extension ScuttleStore {
    public func consumePendingThreadRoute(_ route: PendingThreadRoute) {
        if pendingThreadRoute == route {
            pendingThreadRoute = nil
        }
    }

    public func openThreadLink(_ target: ThreadLinkTarget) async {
        var resolvedEnvironmentId = activeEnvironmentId
        if let environmentId = target.environmentId,
           environments.contains(where: { $0.id == environmentId }) {
            resolvedEnvironmentId = environmentId
            if activeEnvironmentId != environmentId {
                switchActiveEnvironment(environmentId)
            }
        }

        pendingThreadRoute = PendingThreadRoute(
            environmentId: resolvedEnvironmentId ?? target.environmentId,
            threadId: target.threadId
        )

        if resolvedEnvironmentId == activeEnvironmentId {
            await openThread(target.threadId)
        } else {
            openThreadId = target.threadId
        }
    }

    public func openPushNotificationTarget(_ payload: PushNotificationPayload) async {
        var environmentId = payload.environmentId
        var threadId = payload.threadId

        if threadId == nil, let agentId = payload.agentId {
            if let agent = cloudAgents.first(where: { $0.id == agentId }) {
                threadId = agent.primaryThreadId
                if environmentId == nil { environmentId = agent.environmentId }
            } else {
                for (id, connection) in connections {
                    guard let agent = connection.workspace?.agents.first(where: { $0.id == agentId }) else {
                        continue
                    }
                    threadId = agent.threadId
                    if environmentId == nil { environmentId = agent.environment?.id ?? id }
                    break
                }
            }
        }

        if let threadId {
            await openThreadLink(ThreadLinkTarget(environmentId: environmentId, threadId: threadId))
            return
        }

        if let environmentId, environments.contains(where: { $0.id == environmentId }),
           activeEnvironmentId != environmentId {
            switchActiveEnvironment(environmentId)
        }
    }
}
