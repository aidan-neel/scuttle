import Foundation

extension ScuttleStore {
    public func queueConversationMove(
        threadId: String,
        targetEnvironmentId: String?,
        hostEnvironmentId: String? = nil
    ) async throws -> QueueEnvironmentMoveResponse {
        let envId = hostEnvironmentId ?? activeEnvironmentId
        let client = try await clientForEnvironment(envId)
        let result = try await client.queueThreadMove(
            threadId: threadId,
            targetEnvironmentId: targetEnvironmentId
        )
        applyMoveResult(envId: envId, thread: result.thread, handoff: result.handoff)
        return result
    }

    func applyMoveResult(
        envId: String?,
        thread: ThreadItem,
        handoff: EnvironmentHandoff?,
        agent: AgentItem? = nil,
        destinationEnvironmentId: String? = nil
    ) {
        if let envId {
            applyEventToWorkspace(envId: envId, event: .threadUpserted(thread))
            if let agent {
                applyEventToWorkspace(envId: envId, event: .agentUpserted(agent))
            }
        }

        if let remoteThreadId = thread.remoteThreadId,
           let destination = destinationEnvironmentId,
           environments.contains(where: { $0.id == destination }) {
            if activeEnvironmentId != destination {
                switchActiveEnvironment(destination)
            }
            pendingThreadRoute = PendingThreadRoute(environmentId: destination, threadId: remoteThreadId)
        }

        if activeEnvironmentId == envId {
            applyEventToThreadDetail(event: .threadUpserted(thread))
            if let handoff {
                applyEventToThreadDetail(event: .environmentHandoff(handoff))
            }
        }
    }
}
