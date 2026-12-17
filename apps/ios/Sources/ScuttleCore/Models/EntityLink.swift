import Foundation

public struct EntityLink: Hashable, Sendable {
    public enum Kind: String, Sendable {
        case thread = "scuttle-thread://"
        case issue = "scuttle-issue://"
    }

    public let kind: Kind
    public let id: String
    public let environmentId: String?

    public init(kind: Kind, id: String, environmentId: String? = nil) {
        self.kind = kind
        self.id = id
        self.environmentId = environmentId
    }

    public init?(_ raw: String) {
        let kind: Kind = raw.lowercased().hasPrefix(Kind.issue.rawValue) ? .issue : .thread
        guard let target = ThreadLinkTarget(raw: raw, prefix: kind.rawValue) else { return nil }
        self.init(kind: kind, id: target.threadId, environmentId: target.environmentId)
    }

    public var urlString: String {
        ThreadLinkTarget(environmentId: environmentId, threadId: id).urlString(prefix: kind.rawValue)
    }
}

public struct WorkerLink: Codable, Sendable, Equatable, Identifiable {
    public var id: String { childThreadId }
    public let childThreadId: String
    public let key: String?
    public let title: String
    public let status: String
}

extension EntityLink {
    public static func keys(
        projectId: String?, agents: [AgentItem], threads: [ThreadItem], issues: [AgentIssue], workers: [WorkerLink]
    ) -> [String: EntityLink] {
        let agentIDs = Set(agents.filter { $0.projectId == projectId }.map(\.id))
        let threadIDs = Set(threads.filter { $0.projectId == projectId }.map(\.id))
        var result: [String: EntityLink] = [:]

        for issue in issues {
            guard let key = issue.key, result[key] == nil,
                  projectId == nil || issue.agentId.map(agentIDs.contains) == true else { continue }
            result[key] = EntityLink(kind: .issue, id: issue.id)
        }

        for worker in workers {
            guard let key = worker.key, result[key] == nil,
                  projectId == nil || threadIDs.contains(worker.childThreadId) else { continue }
            result[key] = EntityLink(kind: .thread, id: worker.childThreadId)
        }

        return result
    }
}
