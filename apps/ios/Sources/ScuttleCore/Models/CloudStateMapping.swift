import Foundation

extension CloudAgent {
    public var environmentBinding: EnvironmentBinding? {
        guard let environmentId else { return nil }
        return EnvironmentBinding(id: environmentId, name: environmentName ?? environmentId)
    }

    public var asAgentItem: AgentItem {
        AgentItem(
            id: id,
            name: name,
            role: nil,
            purpose: purpose.isEmpty ? nil : purpose,
            lastSummary: lastSummary,
            useGlobalContext: useGlobalContext,
            threadId: primaryThreadId,
            projectId: cloudProjectId,
            projectName: projectName,
            status: needsAttention ? "needs_attention" : nil,
            avatar: nil,
            pinned: pinned,
            activeDelegationCount: nil,
            needsAttention: needsAttention,
            activeWorkers: nil,
            environment: environmentBinding,
            updatedAt: updatedAt
        )
    }
}

extension CloudThread {
    public var environmentBinding: EnvironmentBinding? {
        guard let environmentId else { return nil }
        return EnvironmentBinding(id: environmentId, name: environmentName ?? environmentId)
    }

    public var asThreadItem: ThreadItem {
        ThreadItem(
            id: id,
            worker: nil,
            projectId: cloudProjectId ?? "",
            projectName: projectName,
            title: title,
            runtime: runtime,
            branch: branch ?? "main",
            cwd: cwd ?? "",
            modelSelection: modelSelection,
            runtimeMode: runtimeMode,
            interactionMode: interactionMode,
            status: status.threadStatus,
            costUsd: nil,
            pinnedAt: pinnedAt,
            archivedAt: archivedAt,
            unreadAt: unreadAt,
            activeSummary: activeSummary,
            environment: environmentBinding,
            pendingEnvironmentMove: nil,
            remoteThreadId: nil,
            createdAt: createdAt,
            updatedAt: updatedAt
        )
    }
}

extension CloudTurn {
    public var asThreadTurn: ThreadTurn {
        ThreadTurn(
            id: turnId,
            threadId: threadId,
            origin: "user",
            userMessage: userMessage,
            assistantMessage: assistantMessage.isEmpty ? (finalReport ?? "") : assistantMessage,
            thinkingText: "",
            status: status,
            startedAt: createdAt,
            completedAt: completedAt,
            durationMs: nil,
            costUsd: costUsd,
            usage: nil,
            error: errorMessage,
            modelSelection: modelSelection
        )
    }
}
