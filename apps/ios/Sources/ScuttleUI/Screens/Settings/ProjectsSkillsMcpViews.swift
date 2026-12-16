import ScuttleCore
import SwiftUI

struct ProjectsSettingsView: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette

    private var groups: [(id: String, title: String, projects: [Project])] {
        let targets = WorkspacePool(store).targets
        if targets.isEmpty {
            return [("active", "Projects (\(store.activeWorkspace.projects.count))", store.activeWorkspace.projects)]
        }
        return targets.map { target in
            let name = store.environments.first { $0.id == target.id }.map(prefs.name) ?? target.name
            let title = targets.count > 1 ? "\(name) (\(target.workspace.projects.count))" : "Projects (\(target.workspace.projects.count))"
            return (target.id, title, target.workspace.projects)
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                ForEach(groups, id: \.id) { group in
                    GroupedSection(title: group.title) {
                        if group.projects.isEmpty {
                            Text("No projects on this environment yet.")
                                .font(.geist(.footnote))
                                .foregroundStyle(palette.fgSubtle)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                        } else {
                            ForEach(Array(group.projects.enumerated()), id: \.element.id) { idx, project in
                                if idx > 0 { Hairline(leadingInset: 14) }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(project.name)
                                        .font(.geist(.subheadline, weight: .medium))
                                        .lineLimit(1)
                                        .truncationMode(.tail)
                                    Text(project.path)
                                        .font(.geist(.caption2, mono: true))
                                        .foregroundStyle(palette.fgSubtle)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                            }
                        }
                    }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Projects")
    }
}

struct SkillsSettingsView: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var query = ""

    private var groups: [(id: String, title: String, skills: [ScuttleSkill])] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filter: ([ScuttleSkill]) -> [ScuttleSkill] = { list in
            guard !q.isEmpty else { return list }
            return list.filter { $0.name.lowercased().contains(q) || $0.description.lowercased().contains(q) }
        }
        let targets = WorkspacePool(store).targets
        if targets.isEmpty {
            let matched = filter(store.activeWorkspace.skills ?? [])
            return [("active", "Installed (\(matched.count))", matched)]
        }
        return targets.map { target in
            let name = store.environments.first { $0.id == target.id }.map(prefs.name) ?? target.name
            let matched = filter(target.workspace.skills ?? [])
            let title = targets.count > 1 ? "\(name) (\(matched.count))" : "Installed (\(matched.count))"
            return (target.id, title, matched)
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 8) {
                    ScuttleIcon(.search).foregroundStyle(palette.fgSubtle)
                    TextField("Filter skills", text: $query)
                        .textFieldStyle(.plain)
                        .autocorrectionDisabled()
                    if !query.isEmpty {
                        Button { query = "" } label: {
                            ScuttleIcon(.xCircleSolid).foregroundStyle(palette.fgSubtle)
                        }
                        .buttonStyle(PressableStyle())
                    }
                }
                .font(.geist(.subheadline))
                .padding(.horizontal, 12)
                .frame(minHeight: 42)
                .background(palette.isDark ? palette.panel : palette.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(palette.edge, lineWidth: 1)
                }

                ForEach(groups, id: \.id) { group in
                    GroupedSection(title: group.title) {
                        if group.skills.isEmpty {
                            Text("No skills found.")
                                .font(.geist(.footnote))
                                .foregroundStyle(palette.fgSubtle)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                        } else {
                            ForEach(Array(group.skills.prefix(100).enumerated()), id: \.element.id) { idx, skill in
                                if idx > 0 { Hairline(leadingInset: 14) }
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack(spacing: 8) {
                                        Text(skill.name)
                                            .font(.geist(.subheadline, weight: .medium))
                                            .lineLimit(1)
                                            .truncationMode(.tail)
                                        Spacer(minLength: 8)
                                        Text(skill.source)
                                            .font(.geist(.caption2))
                                            .foregroundStyle(palette.fgSubtle)
                                            .lineLimit(1)
                                    }
                                    Text(skill.description)
                                        .font(.geist(.caption))
                                        .foregroundStyle(palette.fgMuted)
                                        .lineLimit(2)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                            }
                        }
                    }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Skills")
    }
}

struct McpSettingsView: View {
    let store: ScuttleStore

    private struct Group: Identifiable {
        let id: String
        let title: String
        let servers: [ExternalMcpServer]
    }

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var groups: [Group] = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                if loading {
                    GroupedSection(title: "MCP servers") {
                        HStack(spacing: 8) {
                            ActivitySpinner(size: 13)
                            Text("Loading…").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                    }
                } else if groups.isEmpty {
                    GroupedSection(title: "MCP servers") {
                        Text("No external MCP servers configured.")
                            .font(.geist(.footnote))
                            .foregroundStyle(palette.fgSubtle)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14)
                    }
                } else {
                    ForEach(groups) { group in
                        GroupedSection(title: group.title) {
                            if group.servers.isEmpty {
                                Text("No external MCP servers configured.")
                                    .font(.geist(.footnote))
                                    .foregroundStyle(palette.fgSubtle)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(14)
                            } else {
                                ForEach(Array(group.servers.enumerated()), id: \.element.id) { idx, server in
                                    if idx > 0 { Hairline(leadingInset: 14) }
                                    serverRow(server)
                                }
                            }
                        }
                    }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("MCP Servers")
        .task { await load() }
        .refreshable { await load() }
    }

    private func serverRow(_ server: ExternalMcpServer) -> some View {
        let subtitle = server.transport == "http"
            ? (server.url ?? "")
            : ([server.command ?? ""] + server.args).joined(separator: " ")
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(server.name)
                    .font(.geist(.subheadline, weight: .medium))
                    .lineLimit(1)
                    .truncationMode(.tail)
                if !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.geist(.caption2, mono: true))
                        .foregroundStyle(palette.fgSubtle)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
            }
            Spacer(minLength: 8)
            Text(server.enabled ? "Enabled" : "Disabled")
                .font(.geist(.caption, weight: .medium))
                .foregroundStyle(server.enabled ? palette.success : palette.fgSubtle)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
    }

    private func load() async {
        loading = true
        error = nil
        defer { loading = false }

        let targets = WorkspacePool(store).targets
        if targets.isEmpty {
            do {
                let list = try await store.environmentClient().listMcpServers()
                groups = [Group(id: "active", title: "MCP servers (\(list.count))", servers: list)]
            } catch {
                self.error = error.localizedDescription
            }
            return
        }

        var loaded: [Group] = []
        for target in targets {
            let name = store.environments.first { $0.id == target.id }.map(prefs.name) ?? target.name
            do {
                let client = try await store.environmentClient(environmentId: target.id)
                let list = try await client.listMcpServers()
                let title = targets.count > 1 ? "\(name) (\(list.count))" : "MCP servers (\(list.count))"
                loaded.append(Group(id: target.id, title: title, servers: list))
            } catch {
                self.error = "\(name) · \(error.localizedDescription)"
            }
        }
        groups = loaded
    }
}
