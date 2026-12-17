import ScuttleCore
import SwiftUI

struct IssueDetailSheet: View {
    let store: ScuttleStore
    let target: EntityLink
    @Environment(\.palette) private var palette
    @State private var fetched: AgentIssue?
    @State private var failure: String?

    private var environment: String? { target.environmentId ?? store.activeEnvironmentId }

    private var connection: EnvironmentConnectionState? {
        guard let environment else { return nil }
        return store.connections[environment]
    }

    private var issue: AgentIssue? {
        connection?.workspace?.issues?.first { $0.id == target.id } ?? fetched
    }

    var body: some View {
        SheetScaffold(title: issue?.key ?? "Issue") {
            if let issue {
                details(issue)
            } else if let failure {
                Text(failure).foregroundStyle(palette.fgMuted)
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 100)
            }
        }
        .environment(\.transcriptStore, store)
        .environment(\.transcriptEnvironment, environment)
        .task(id: target) {
            guard issue == nil, let environment else { return }
            do {
                fetched = try await store.issue(target.id, environmentId: environment)
            } catch {
                failure = error.localizedDescription
            }
        }
    }

    private func linkedThreads(
        _ issue: AgentIssue, workspace: WorkspaceSnapshot, links: [EntityLink]
    ) -> [EntityLink] {
        let workers = (workspace.delegations ?? []).filter { $0.issueId == issue.id }
        let ids = [issue.assignedThreadId].compactMap { $0 } + workers.map(\.childThreadId)
        let assigned = ids.map { EntityLink(kind: .thread, id: $0) }
        var seen: Set<EntityLink> = []

        return (assigned + links).filter { $0.kind == .thread && seen.insert($0).inserted }
    }

    private func details(_ issue: AgentIssue) -> some View {
        let workspace = connection?.workspace ?? WorkspaceSnapshot()
        let project = workspace.agents.first { $0.id == issue.agentId }?.projectId
        let keys = EntityLink.keys(
            projectId: project, agents: workspace.agents, threads: workspace.threads,
            issues: workspace.issues ?? [], workers: connection?.workers ?? [])
        let description = issue.description ?? ""
        let links = MarkdownInline.references(in: MarkdownParser.parse(description), keys: keys)
        let threads = linkedThreads(issue, workspace: workspace, links: links)

        return VStack(alignment: .leading, spacing: 16) {
            Text(verbatim: issue.title)
                .font(.geist(size: 23, weight: .semibold))
                .foregroundStyle(palette.fg)
                .accessibilityAddTraits(.isHeader)
            EntityStatus(status: issue.status, priority: issue.priority)

            if !description.isEmpty {
                MarkdownView(text: description).environment(\.entityKeys, keys)
            }

            if !threads.isEmpty {
                Text("Linked threads")
                    .font(.geist(size: 15, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                ForEach(threads, id: \.self) { EntityCard(target: $0) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
