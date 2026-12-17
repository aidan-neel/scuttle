import Foundation

extension EnvironmentClient {
    func workerLinks() async throws -> [WorkerLink] {
        try await request("/api/delegations", method: "GET")
    }

    public func issue(_ id: String) async throws -> AgentIssue {
        let issues: [AgentIssue] = try await request("/api/issues", method: "GET")
        guard let issue = issues.first(where: { $0.id == id }) else {
            throw APIError(statusCode: 404, message: "This issue is no longer available.")
        }

        return issue
    }
}

extension ScuttleStore {
    public func refreshWorkerLinks(in environment: String) async throws {
        let previous = connections[environment]?.workers ?? []
        let client = try await clientForEnvironment(environment)
        var links = try await client.workerLinks()
        try Task.checkCancellation()
        guard var connection = connections[environment] else { return }

        if connection.workers != previous {
            for worker in connection.workers where !previous.contains(worker) {
                upsert(&links, worker, prepend: true)
            }
        }

        connection.workers = links
        setConnection(connection, for: environment, invalidatesThreads: false)
    }

    public func issue(_ id: String, environmentId: String) async throws -> AgentIssue {
        let client = try await clientForEnvironment(environmentId)
        return try await client.issue(id)
    }
}
