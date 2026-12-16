import ScuttleCore
import SwiftUI

struct ProvidersSettingsView: View {
    let store: ScuttleStore

    private struct Selection: Hashable {
        let key: ProviderCatalog.Key
        let environmentId: String
    }

    private struct Setup: Identifiable {
        let id: String
        let registry: Bool
    }

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var selection: Selection?
    @State private var setup: Setup?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let targets = WorkspacePool(store).targets
        let catalog = ProviderCatalog(targets)

        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let error {
                    Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger)
                }
                if targets.isEmpty && WorkspaceAvailability(store) == .checking {
                    ActivitySpinner(size: 18, color: palette.fgMuted)
                        .frame(maxWidth: .infinity)
                        .accessibilityLabel("Loading providers")
                } else if targets.isEmpty {
                    ConnectionRecovery(store: store)
                } else if catalog.rows.isEmpty {
                    Text("No providers found")
                        .font(.geist(.body)).foregroundStyle(palette.fgSubtle)
                        .frame(maxWidth: .infinity).padding(.top, 36)
                } else {
                    section("Available", rows: catalog.rows.filter { $0.primary.provider.isReady })
                    section("Set up", rows: catalog.rows.filter { !$0.primary.provider.isReady })
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 20)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Providers")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button { Task { await refreshAll() } } label: {
                    if busy {
                        ActivitySpinner(size: 16)
                    } else {
                        ScuttleIcon(.refresh, size: 18)
                    }
                }
                .disabled(busy)
                .accessibilityLabel("Refresh providers")

                Menu {
                    setupAction("Add custom provider", registry: false, targets: targets)
                    setupAction("Browse ACP registry", registry: true, targets: targets)
                } label: {
                    ScuttleIcon(.plus, size: 20)
                }
                .disabled(targets.isEmpty)
                .accessibilityLabel("Add provider")
            }
        }
        .refreshable { await refreshAll() }
        .navigationDestination(item: $selection) { item in
            let hosts = catalog.rows.first { $0.id == item.key }?.hosts ?? []
            ProviderDetailView(store: store, providerId: item.key.provider,
                               environmentId: item.environmentId, hosts: hosts)
                .id(item)
        }
        .sheet(item: $setup) { item in
            if item.registry {
                AcpRegistrySheet(store: store, environmentId: item.id).scuttleSheet(palette: palette, size: .full)
            } else {
                AddProviderSheet(store: store, environmentId: item.id).scuttleSheet(palette: palette, size: .fitted)
            }
        }
    }

    @ViewBuilder
    private func section(_ title: String, rows: [ProviderCatalog.Row]) -> some View {
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.geist(size: 15, weight: .medium)).foregroundStyle(palette.fgSubtle)
                    .padding(.horizontal, 8).padding(.bottom, 5)
                ForEach(rows) { row in
                    let provider = row.primary.provider
                    Button {
                        selection = Selection(key: row.id, environmentId: row.primary.environmentId)
                    } label: {
                        HStack(spacing: 14) {
                            ProviderBrandMark(kind: provider.kind, size: 26)
                            Text(provider.displayName).font(.geist(size: 17, weight: .medium))
                                .lineLimit(2).layoutPriority(1)
                            Spacer(minLength: 0)
                            Text(provider.isReady ? "\(row.modelCount) \(row.modelCount == 1 ? "model" : "models")"
                                 : provider.availabilityLabel)
                                .font(.geist(size: 14)).foregroundStyle(palette.fgSubtle)
                                .multilineTextAlignment(.trailing)
                            ScuttleIcon(.chevronRight, size: 15).foregroundStyle(palette.fgFaint)
                        }
                        .padding(.horizontal, 8).frame(minHeight: 58)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(RowButtonStyle())
                }
            }
        }
    }

    @ViewBuilder
    private func setupAction(_ title: String, registry: Bool, targets: [WorkspacePool.Target]) -> some View {
        if targets.count == 1, let target = targets.first {
            Button(title) { setup = Setup(id: target.id, registry: registry) }
        } else {
            Menu(title) {
                ForEach(targets, id: \.id) { target in
                    Button(machineName(target)) { setup = Setup(id: target.id, registry: registry) }
                }
            }
        }
    }

    private func machineName(_ target: WorkspacePool.Target) -> String {
        store.environments.first { $0.id == target.id }.map(prefs.name) ?? target.name
    }

    private func refreshAll() async {
        guard !busy else { return }

        busy = true
        error = nil
        defer { busy = false }

        await store.refreshAccountAndWorkspaces()
        for target in WorkspacePool(store).targets {
            do {
                _ = try await store.refreshProviders(environmentId: target.id)
            } catch {
                self.error = "\(machineName(target)) · \(error.localizedDescription)"
            }
        }
    }
}

private struct AddProviderSheet: View {
    let store: ScuttleStore
    let environmentId: String
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var kind = "claude"
    @State private var name = ""
    @State private var binaryPath = ""
    @State private var launchArgs = ""
    @State private var busy = false
    @State private var error: String?

    private let kinds = ["claude", "codex", "antigravity", "opencode", "copilot", "muse"]

    var body: some View {
        SheetScaffold(title: "Add provider") {
            VStack(alignment: .leading, spacing: 14) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                GroupedSection(title: "Instance") {
                    VStack(alignment: .leading, spacing: 12) {
                        Menu {
                            ForEach(kinds, id: \.self) { item in
                                Button(item.capitalized) { kind = item }
                            }
                        } label: {
                            HStack {
                                Text("Kind")
                                Spacer()
                                Text(kind.capitalized).foregroundStyle(palette.fgSubtle)
                                ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
                            }
                            .font(.geist(.subheadline))
                        }
                        .buttonStyle(MenuPressStyle())
                        TextField("Name (e.g. Claude Work)", text: $name)
                            .textFieldStyle(.plain).padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        TextField("Binary path (optional)", text: $binaryPath)
                            .textFieldStyle(.plain).font(.geist(.subheadline, mono: true)).padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        TextField("Launch args (optional)", text: $launchArgs)
                            .textFieldStyle(.plain).font(.geist(.subheadline, mono: true)).padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                    .padding(14)
                }
                Button {
                    Task { await add() }
                } label: {
                    Text(busy ? "Adding…" : "Add provider").font(.geist(.subheadline, weight: .semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(palette.primaryFill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .foregroundStyle(palette.onPrimary)
                }
                .buttonStyle(PressableStyle(pressedScale: 0.97)).disabled(busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .foregroundStyle(palette.fg)
        }
    }

    private func add() async {
        busy = true; error = nil; defer { busy = false }
        do {
            _ = try await store.createProvider(CreateProviderInstancePayload(
                kind: kind, name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                binaryPath: binaryPath.isEmpty ? nil : binaryPath,
                launchArgs: launchArgs.isEmpty ? nil : launchArgs), environmentId: environmentId)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct AcpRegistrySheet: View {
    let store: ScuttleStore
    let environmentId: String
    @Environment(\.palette) private var palette
    @State private var agents: [AcpRegistryAgentSummary] = []
    @State private var loading = true
    @State private var installingId: String?
    @State private var error: String?

    var body: some View {
        SheetScaffold(title: "ACP registry") {
            VStack(alignment: .leading, spacing: 14) {
                if let error {
                    Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger)
                }
                if loading && agents.isEmpty {
                    ActivitySpinner(size: 18, color: palette.fgMuted)
                        .frame(maxWidth: .infinity, minHeight: 100)
                        .accessibilityLabel("Loading registry")
                } else if agents.isEmpty && error == nil {
                    Text("No agents available").font(.geist(.subheadline)).foregroundStyle(palette.fgSubtle)
                } else if !agents.isEmpty {
                    GroupedSection(title: "Available agents") {
                        ForEach(Array(agents.enumerated()), id: \.element.id) { idx, agent in
                            if idx > 0 { Hairline(leadingInset: 14) }
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(agent.name).font(.geist(.subheadline, weight: .medium))
                                    Text(agent.description).font(.geist(.caption)).foregroundStyle(palette.fgSubtle).lineLimit(2)
                                }
                                Spacer(minLength: 8)
                                if agent.installed {
                                    Text("Installed").font(.geist(.caption)).foregroundStyle(palette.success)
                                } else {
                                    Button(installingId == agent.id ? "Installing…" : "Install") {
                                        Task { await install(agent) }
                                    }
                                    .font(.geist(.caption, weight: .semibold)).foregroundStyle(palette.accentText)
                                    .disabled(installingId != nil)
                                }
                            }
                            .padding(14)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(palette.fg)
        }
        .task { await load() }
    }

    private func load() async {
        loading = true; defer { loading = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            agents = try await client.listAcpRegistry()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func install(_ agent: AcpRegistryAgentSummary) async {
        installingId = agent.id; error = nil; defer { installingId = nil }
        do {
            _ = try await store.installAcpAgent(agentId: agent.id, name: agent.name, environmentId: environmentId)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
