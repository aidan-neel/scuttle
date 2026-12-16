import ScuttleCore
import SwiftUI

enum WorkspaceAvailability {
    case checking, available, unavailable

    @MainActor init(_ store: ScuttleStore) {
        var checking = store.discoveringEnvironments
        for machine in store.environments where machine.isOnline {
            guard let state = store.connections[machine.id] else {
                checking = true
                continue
            }
            if state.transport.route == .offline { continue }
            if state.workspace != nil {
                self = .available
                return
            }
            if state.lastError == nil { checking = true }
        }
        self = checking ? .checking : .unavailable
    }
}

struct WorkspacePool {
    struct Target {
        let id: String
        let name: String
        let workspace: WorkspaceSnapshot
    }

    struct Entry: Identifiable {
        struct ID: Hashable {
            let environment: String
            let project: String
        }

        let project: Project
        let target: Target
        var id: ID { ID(environment: target.id, project: project.id) }
    }

    let targets: [Target]
    let projects: [Entry]

    @MainActor init(_ store: ScuttleStore, environmentId: String? = nil) {
        let machines = store.environments.compactMap { env -> Target? in
            if let environmentId, environmentId != env.id { return nil }
            guard env.isOnline, let connection = store.connections[env.id],
                  connection.transport.route != .offline, let workspace = connection.workspace else { return nil }

            return Target(id: env.id, name: env.name, workspace: workspace)
        }
        targets = machines.sorted { $0.id == store.activeEnvironmentId && $1.id != store.activeEnvironmentId }
        projects = machines.flatMap { target in
            target.workspace.localThreadProjects.map { Entry(project: $0, target: target) }
        }
        .sorted { $0.project.name.localizedStandardCompare($1.project.name) == .orderedAscending }
    }

    func title(_ id: Entry.ID?) -> String {
        guard let id else { return "Auto" }
        guard let entry = projects.first(where: { $0.id == id }) else { return "Project unavailable" }

        let name = entry.project.name
        let duplicate = projects.contains { $0.id != id && $0.project.name == name }
        return duplicate ? "\(name) · \(entry.target.name)" : name
    }

    private func candidates(_ project: Entry.ID?) -> [Target] {
        guard let project else { return targets }
        guard let entry = projects.first(where: { $0.id == project }) else { return [] }

        return [entry.target]
    }

    func target(for project: Entry.ID?, model: ModelChoice?) -> Target? {
        let available = candidates(project)
        guard let model else { return available.first }

        return available.first { target in
            target.workspace.providers.contains { provider in
                provider.isReady && provider.id == model.selection.providerId
                    && provider.kind == model.selection.providerKind
                    && provider.models?.contains { $0.id == model.selection.model } == true
            }
        }
    }

    func catalog(for project: Entry.ID?) -> WorkspaceSnapshot {
        let providers = candidates(project).flatMap(\.workspace.providers).filter(\.isReady)
        let groups = Dictionary(grouping: providers, by: \.id)
        var included = Set<String>()
        var catalog: [ProviderSnapshot] = []

        for provider in providers where included.insert(provider.id).inserted {
            var seen = Set<String>()
            let matches = groups[provider.id, default: []].filter { $0.kind == provider.kind }
            let models = matches.flatMap { source in
                (source.models ?? []).compactMap { model -> ProviderModelInfo? in
                    guard seen.insert(model.id).inserted else { return nil }

                    return ProviderModelInfo(
                        id: model.id, label: model.label, efforts: model.efforts,
                        defaultEffort: model.defaultEffort ?? source.defaultEffort)
                }
            }
            catalog.append(ProviderSnapshot(id: provider.id, kind: provider.kind, name: provider.name, models: models))
        }
        return WorkspaceSnapshot(providers: catalog)
    }
}

struct ProjectOptions: View {
    let pool: WorkspacePool
    @Binding var selection: WorkspacePool.Entry.ID?

    var body: some View {
        Button { selection = nil } label: {
            if selection == nil { Label("Auto", icon: .check) } else { Text("Auto") }
        }
        ForEach(pool.projects) { entry in
            Button { selection = entry.id } label: {
                if entry.id == selection {
                    Label(pool.title(entry.id), icon: .check)
                } else {
                    Text(pool.title(entry.id))
                }
            }
        }
    }
}
