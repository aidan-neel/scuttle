import ScuttleCore
import SwiftUI

struct ProvidersSettingsView: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var authById: [String: ProviderAuthInfo] = [:]
    @State private var busy = false
    @State private var error: String?
    @State private var showingAdd = false
    @State private var showingRegistry = false

    private var envName: String {
        store.activeEnvironment.map(prefs.name) ?? "This machine"
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if store.environments.count > 1 {
                    envSwitcher
                }

                if let error {
                    Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger).padding(.horizontal, 4)
                }

                let providers = store.activeWorkspace.providers
                let ready = providers.count(where: \.isReady)
                GroupedSection(title: "On \(envName) · \(ready) of \(providers.count) ready") {
                    if providers.isEmpty {
                        Text("No providers reported by \(envName).")
                            .font(.geist(.subheadline)).foregroundStyle(palette.fgSubtle).padding(14)
                    } else {
                        ForEach(Array(providers.enumerated()), id: \.element.id) { index, provider in
                            if index > 0 { Hairline(leadingInset: 14) }
                            providerRow(provider)
                        }
                    }
                }

                GroupedSection(title: "Actions") {
                    Button {
                        Task { await refreshAll() }
                    } label: {
                        HStack {
                            Label(busy ? "Refreshing providers…" : "Refresh all providers", icon: .refresh)
                            Spacer()
                            if busy { ActivitySpinner(size: 13) }
                        }
                        .font(.geist(.subheadline)).padding(.horizontal, 14).frame(minHeight: 46)
                    }
                    .buttonStyle(RowButtonStyle()).disabled(busy)
                    Hairline(leadingInset: 14)
                    Button { showingAdd = true } label: {
                        HStack {
                            Label("Add custom provider", icon: .plusCircle)
                            Spacer()
                            ScuttleIcon(.chevronRight).foregroundStyle(palette.fgFaint)
                        }
                        .font(.geist(.subheadline)).padding(.horizontal, 14).frame(minHeight: 46)
                    }
                    .buttonStyle(RowButtonStyle())
                    Hairline(leadingInset: 14)
                    Button { showingRegistry = true } label: {
                        HStack {
                            Label("Browse ACP registry", icon: .box)
                            Spacer()
                            ScuttleIcon(.chevronRight).foregroundStyle(palette.fgFaint)
                        }
                        .font(.geist(.subheadline)).padding(.horizontal, 14).frame(minHeight: 46)
                    }
                    .buttonStyle(RowButtonStyle())
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.panel.ignoresSafeArea())
        .navigationTitle("Providers")
        .task(id: store.activeEnvironmentId) { await loadAuth() }
        .sheet(isPresented: $showingAdd) {
            AddProviderSheet(store: store).scuttleSheet(palette: palette, detents: [.medium, .large])
        }
        .sheet(isPresented: $showingRegistry) {
            AcpRegistrySheet(store: store).scuttleSheet(palette: palette, detents: [.medium, .large])
        }
    }

    private var envSwitcher: some View {
        HStack(spacing: 2) {
            ForEach(store.environments.prefix(3)) { env in
                let active = env.id == store.activeEnvironmentId
                Button {
                    Task { await store.selectEnvironment(env.id) }
                } label: {
                    HStack(spacing: 5) {
                        OnlineDot(online: env.isOnline)
                        Text(prefs.name(env))
                            .font(.geist(size: 12.5, weight: active ? .semibold : .medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(active ? palette.fg : palette.fgMuted)
                    .frame(maxWidth: .infinity, minHeight: 30)
                    .background(
                        active ? palette.raised : .clear,
                        in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                    )
                }
                .buttonStyle(.plain)
            }
        }
        .padding(3)
        .scuttleRaisedCard(cornerRadius: 8)
    }

    private func providerRow(_ provider: ProviderSnapshot) -> some View {
        let count = provider.models?.count ?? 0
        return HStack(spacing: 10) {
            NavigationLink {
                ProviderDetailView(store: store, providerId: provider.id, initialAuth: authById[provider.id])
            } label: {
                HStack(spacing: 11) {
                    ProviderBrandMark(kind: provider.kind, size: 20)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(provider.displayName).font(.geist(.subheadline, weight: .medium)).lineLimit(1)
                            if let version = provider.version, !version.isEmpty {
                                Text("v\(version)").font(.geist(.caption2, mono: true)).foregroundStyle(palette.fgSubtle)
                            }
                        }
                        Text("\(statusLabel(provider)) · \(count) \(count == 1 ? "model" : "models")")
                            .font(.geist(.caption)).foregroundStyle(statusColor(provider)).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    ScuttleIcon(.chevronRight, size: 14).foregroundStyle(palette.fgFaint)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            ScuttleSwitch(isOn: provider.enabled != false) {
                Task { await toggleProvider(provider) }
            }
            .accessibilityLabel("Enable \(provider.displayName)")
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func statusColor(_ provider: ProviderSnapshot) -> Color {
        if provider.enabled == false { return palette.fgFaint }
        switch provider.status {
        case "ready": return palette.success
        case "unauthenticated": return palette.warning
        case "unavailable": return palette.danger
        default: return palette.fgSubtle
        }
    }

    private func statusLabel(_ provider: ProviderSnapshot) -> String {
        if provider.enabled == false { return "Disabled" }
        switch provider.status {
        case "ready": return provider.version.map { "Ready (\($0))" } ?? "Ready"
        case "unauthenticated": return "Sign in required"
        case "unavailable": return "Not installed"
        case "probing": return "Checking"
        default: return provider.status?.capitalized ?? "Ready"
        }
    }

    private func loadAuth() async {
        do {
            let client = try await store.environmentClient()
            let list = try await client.listProviderAuth()
            authById = Dictionary(uniqueKeysWithValues: list.map { ($0.providerId, $0) })
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func refreshAll() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            _ = try await store.refreshProviders()
            await loadAuth()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func toggleProvider(_ provider: ProviderSnapshot) async {
        error = nil
        do {
            _ = try await store.updateProvider(
                id: provider.id, patch: ProviderConfigPatch(enabled: provider.enabled == false))
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct AddProviderSheet: View {
    let store: ScuttleStore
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
                        .buttonStyle(.plain)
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
                .buttonStyle(.plain).disabled(busy || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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
                launchArgs: launchArgs.isEmpty ? nil : launchArgs))
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct AcpRegistrySheet: View {
    let store: ScuttleStore
    @Environment(\.palette) private var palette
    @State private var agents: [AcpRegistryAgentSummary] = []
    @State private var loading = true
    @State private var installingId: String?
    @State private var error: String?

    var body: some View {
        SheetScaffold(title: "ACP registry") {
            VStack(alignment: .leading, spacing: 14) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                if loading {
                    HStack(spacing: 8) {
                        ActivitySpinner(size: 13)
                        Text("Loading registry…").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                    }
                } else {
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
            .foregroundStyle(palette.fg)
        }
        .task { await load() }
    }

    private func load() async {
        loading = true; defer { loading = false }
        do {
            let client = try await store.environmentClient()
            agents = try await client.listAcpRegistry()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func install(_ agent: AcpRegistryAgentSummary) async {
        installingId = agent.id; error = nil; defer { installingId = nil }
        do {
            _ = try await store.installAcpAgent(agentId: agent.id, name: agent.name)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
