import ScuttleCore
import SwiftUI

struct ProjectsSettingsView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var name = ""
    @State private var path = ""
    @State private var listing: DirectoryListing?
    @State private var browsing = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }

                GroupedSection(title: "Projects (\(store.activeWorkspace.projects.count))") {
                    if store.activeWorkspace.projects.isEmpty {
                        Text("No projects added on this machine yet. Add a folder below or start a thread using the scratch workspace.")
                            .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).padding(14)
                    } else {
                        ForEach(Array(store.activeWorkspace.projects.enumerated()), id: \.element.id) { idx, project in
                            if idx > 0 { Hairline(leadingInset: 14) }
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(project.name).font(.geist(.subheadline, weight: .medium))
                                    Text(project.path).font(.geist(.caption2, mono: true)).foregroundStyle(palette.fgSubtle).lineLimit(1)
                                }
                                Spacer(minLength: 8)
                                if project.isScratch != true {
                                    Button {
                                        Task { await remove(project.id) }
                                    } label: {
                                        ScuttleIcon(.trash, size: 17).foregroundStyle(palette.danger)
                                    }
                                    .buttonStyle(PressableStyle(pressedScale: 0.97))
                                }
                            }
                            .padding(.horizontal, 14).padding(.vertical, 10)
                        }
                    }
                }

                GroupedSection(title: "Add project") {
                    VStack(alignment: .leading, spacing: 10) {
                        TextField("Project name", text: $name)
                            .textFieldStyle(.plain).padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        TextField("Absolute path on machine", text: $path)
                            .textFieldStyle(.plain).font(.geist(.subheadline, mono: true)).autocorrectionDisabled()
                            .padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        HStack(spacing: 12) {
                            Button(busy ? "Adding…" : "Add project") { Task { await addProject() } }
                                .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
                                .disabled(busy || path.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            Spacer()
                            Button("Browse folders") {
                                browsing = true
                                Task { await loadDir(path.isEmpty ? nil : path) }
                            }
                            .font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
                        }
                    }
                    .padding(14)
                }

                if browsing, let listing {
                    GroupedSection(title: listing.path) {
                        if let parent = listing.parentPath {
                            Button { Task { await loadDir(parent) } } label: {
                                Label("Up to parent", icon: .arrowUpLeft)
                                    .font(.geist(.subheadline)).padding(14).frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .buttonStyle(RowButtonStyle())
                            Hairline(leadingInset: 14)
                        }
                        ForEach(Array(listing.entries.prefix(60).enumerated()), id: \.element.id) { idx, entry in
                            if idx > 0 { Hairline(leadingInset: 14) }
                            HStack {
                                Button { Task { await loadDir(entry.path) } } label: {
                                    HStack(spacing: 8) {
                                        ScuttleIcon(entry.isGitRepo ? .folderKanban : .folder)
                                            .foregroundStyle(entry.isGitRepo ? palette.accentText : palette.fgSubtle)
                                        Text(entry.name).font(.geist(.subheadline)).lineLimit(1)
                                        Spacer()
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(PressableStyle(pressedScale: 0.97))
                                Button("Use") {
                                    path = entry.path
                                    if name.isEmpty { name = entry.name }
                                    browsing = false
                                }
                                .font(.geist(.caption, weight: .semibold)).foregroundStyle(palette.accentText)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 10)
                        }
                    }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.panel.ignoresSafeArea())
        .navigationTitle("Projects")
    }

    private func addProject() async {
        busy = true; error = nil; defer { busy = false }
        let cleanPath = path.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallbackName = (cleanPath as NSString).lastPathComponent
        do {
            _ = try await store.createProject(name: cleanName.isEmpty ? fallbackName : cleanName, path: cleanPath)
            name = ""; path = ""
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remove(_ id: String) async {
        error = nil
        do { try await store.deleteProject(id: id) } catch { self.error = error.localizedDescription }
    }

    private func loadDir(_ dir: String?) async {
        error = nil
        do {
            let client = try await store.environmentClient()
            listing = try await client.listDirectory(path: dir)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct SkillsSettingsView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var query = ""
    @State private var busy = false
    @State private var error: String?

    private var skills: [ScuttleSkill] {
        let all = store.activeWorkspace.skills ?? []
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return all }
        return all.filter { $0.name.lowercased().contains(q) || $0.description.lowercased().contains(q) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                GroupedSection(title: "Skills") {
                    HStack {
                        Text("Enable skills").font(.geist(.subheadline))
                        Spacer()
                        ScuttleSwitch(isOn: store.activeWorkspace.skillSettings?.enabled ?? true) {
                            Task { await toggle(!(store.activeWorkspace.skillSettings?.enabled ?? true)) }
                        }
                    }
                    .padding(.horizontal, 14).frame(minHeight: 46)
                    Hairline(leadingInset: 14)
                    Button { Task { await rescan() } } label: {
                        HStack {
                            Label(busy ? "Rescanning…" : "Rescan skill folders", icon: .refresh)
                            Spacer()
                            if busy { ActivitySpinner(size: 13) }
                        }
                        .font(.geist(.subheadline)).padding(.horizontal, 14).frame(minHeight: 46)
                    }
                    .buttonStyle(RowButtonStyle()).disabled(busy)
                }

                TextField("Filter skills", text: $query)
                    .textFieldStyle(.plain).font(.geist(.subheadline)).padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                GroupedSection(title: "Installed (\(skills.count))") {
                    if skills.isEmpty {
                        Text("No skills found.").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).padding(14)
                    } else {
                        ForEach(Array(skills.prefix(100).enumerated()), id: \.element.id) { idx, skill in
                            if idx > 0 { Hairline(leadingInset: 14) }
                            VStack(alignment: .leading, spacing: 3) {
                                HStack {
                                    Text(skill.name).font(.geist(.subheadline, weight: .medium))
                                    Spacer()
                                    Text(skill.source).font(.geist(.caption2)).foregroundStyle(palette.fgSubtle)
                                }
                                Text(skill.description).font(.geist(.caption)).foregroundStyle(palette.fgMuted).lineLimit(2)
                            }
                            .padding(.horizontal, 14).padding(.vertical, 10)
                        }
                    }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.panel.ignoresSafeArea())
        .navigationTitle("Skills")
    }

    private func toggle(_ enabled: Bool) async {
        error = nil
        do { _ = try await store.updateSkillSettings(enabled: enabled) } catch { self.error = error.localizedDescription }
    }

    private func rescan() async {
        busy = true; error = nil; defer { busy = false }
        do { _ = try await store.rescanSkills() } catch { self.error = error.localizedDescription }
    }
}

struct McpSettingsView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var servers: [ExternalMcpServer] = []
    @State private var testResult: [String: String] = [:]
    @State private var name = ""
    @State private var transport = "stdio"
    @State private var command = ""
    @State private var argsText = ""
    @State private var url = ""
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                serversSection
                addServerSection
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.panel.ignoresSafeArea())
        .navigationTitle("MCP Servers")
        .task { await load() }
    }

    private var serversSection: some View {
        GroupedSection(title: "MCP servers") {
            if loading {
                HStack(spacing: 8) {
                    ActivitySpinner(size: 13)
                    Text("Loading…").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                }.padding(14)
            } else if servers.isEmpty {
                Text("No external MCP servers configured.").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).padding(14)
            } else {
                ForEach(Array(servers.enumerated()), id: \.element.id) { idx, server in
                    if idx > 0 { Hairline(leadingInset: 14) }
                    serverRow(server)
                }
            }
        }
    }

    private func serverRow(_ server: ExternalMcpServer) -> some View {
        let subtitle = server.transport == "http"
            ? (server.url ?? "")
            : ([server.command ?? ""] + server.args).joined(separator: " ")
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(server.name).font(.geist(.subheadline, weight: .medium))
                    Text(subtitle).font(.geist(.caption2, mono: true)).foregroundStyle(palette.fgSubtle).lineLimit(1)
                }
                Spacer()
                ScuttleSwitch(isOn: server.enabled) { Task { await toggle(server) } }
            }
            HStack(spacing: 14) {
                Button("Test") { Task { await test(server) } }
                    .font(.geist(.caption, weight: .medium)).foregroundStyle(palette.accentText)
                Button("Delete") { Task { await remove(server.id) } }
                    .font(.geist(.caption)).foregroundStyle(palette.danger)
                if let msg = testResult[server.id] {
                    Text(msg).font(.geist(.caption2)).foregroundStyle(palette.fgSubtle).lineLimit(1)
                }
            }
        }
        .padding(14)
    }

    private var addServerSection: some View {
        GroupedSection(title: "Add MCP server") {
            VStack(alignment: .leading, spacing: 10) {
                TextField("Name", text: $name).textFieldStyle(.plain).padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                Picker("Transport", selection: $transport) {
                    Text("stdio").tag("stdio")
                    Text("http").tag("http")
                }.pickerStyle(.segmented)
                if transport == "stdio" {
                    TextField("Command (e.g. npx)", text: $command).textFieldStyle(.plain).font(.geist(.subheadline, mono: true))
                        .autocorrectionDisabled().padding(10)
                        .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    TextField("Args (space-separated)", text: $argsText).textFieldStyle(.plain).font(.geist(.subheadline, mono: true))
                        .autocorrectionDisabled().padding(10)
                        .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                } else {
                    TextField("https://…", text: $url).textFieldStyle(.plain).font(.geist(.subheadline, mono: true))
                        .autocorrectionDisabled().padding(10)
                        .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                Button("Add server") { Task { await create() } }
                    .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(14)
        }
    }

    private func load() async {
        loading = true; defer { loading = false }
        do { servers = try await store.environmentClient().listMcpServers() } catch { self.error = error.localizedDescription }
    }

    private func create() async {
        error = nil
        do {
            let args = argsText.split(separator: " ").map(String.init)
            _ = try await store.environmentClient().createMcpServer(CreateExternalMcpServerPayload(
                name: name.trimmingCharacters(in: .whitespacesAndNewlines), transport: transport,
                command: transport == "stdio" ? command : nil,
                args: transport == "stdio" ? args : nil,
                url: transport == "http" ? url : nil))
            name = ""; command = ""; argsText = ""; url = ""
            await load()
        } catch { self.error = error.localizedDescription }
    }

    private func toggle(_ server: ExternalMcpServer) async {
        do { _ = try await store.environmentClient().toggleMcpServer(id: server.id, enabled: !server.enabled); await load() }
        catch { self.error = error.localizedDescription }
    }

    private func test(_ server: ExternalMcpServer) async {
        testResult[server.id] = "Testing…"
        do {
            let res = try await store.environmentClient().testMcpServer(id: server.id)
            testResult[server.id] = res.ok ? "OK · \(res.toolCount) tools (\(Int(res.latencyMs))ms)" : (res.error ?? "Failed")
        } catch { testResult[server.id] = error.localizedDescription }
    }

    private func remove(_ id: String) async {
        do { try await store.environmentClient().deleteMcpServer(id: id); await load() }
        catch { self.error = error.localizedDescription }
    }
}
