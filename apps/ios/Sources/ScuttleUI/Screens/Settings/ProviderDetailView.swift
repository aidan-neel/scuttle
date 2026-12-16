import ScuttleCore
import SwiftUI

struct ProviderDetailView: View {
    let store: ScuttleStore
    let providerId: String
    let environmentId: String
    let hosts: [ProviderCatalog.Host]

    @Environment(WorkspacePreferences.self) private var prefs
    @State private var selectedHost: String?

    var body: some View {
        let id = selectedHost ?? environmentId
        let provider = hosts.first { $0.environmentId == id }?.provider

        Group {
            if let provider {
                ProviderConfiguration(store: store, provider: provider, environmentId: id, machine: name(id))
                    .id(id)
            } else {
                Text("Provider unavailable on \(name(id))").font(.geist(.body))
            }
        }
        .navigationTitle(provider?.displayName ?? providerId)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            if hosts.count > 1 || provider == nil && !hosts.isEmpty {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        ForEach(hosts) { host in
                            Button { selectedHost = host.environmentId } label: {
                                let title = "\(name(host.environmentId)) · \(host.provider.availabilityLabel)"
                                if id == host.environmentId { Label(title, icon: .check) } else { Text(title) }
                            }
                        }
                    } label: {
                        ScuttleIcon(.chevronDown, size: 18)
                    }
                    .accessibilityLabel("Manage on another machine")
                }
            }
        }
    }

    private func name(_ id: String) -> String {
        store.environments.first { $0.id == id }.map(prefs.name) ?? "Disconnected machine"
    }
}

private struct ProviderConfiguration: View {
    let store: ScuttleStore
    let provider: ProviderSnapshot
    let environmentId: String
    let machine: String

    private var providerId: String { provider.id }

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var auth: ProviderAuthInfo?
    @State private var authFailure: String?
    @State private var apiKey = ""
    @State private var loginCode = ""
    @State private var binaryPath = ""
    @State private var launchArgs = ""
    @State private var defaultModel = ""
    @State private var defaultEffort = ""
    @State private var busy = false
    @State private var notice: String?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                statusSection
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                if let notice { Text(notice).font(.geist(.footnote)).foregroundStyle(palette.success) }
                authSection(provider)
                configSection(provider)
                if provider.isBuiltIn != true {
                    Button("Delete provider") { Task { await removeProvider() } }
                        .buttonStyle(SheetActionStyle()).foregroundStyle(palette.danger)
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .onAppear { syncFields() }
        .task { await refreshAuth() }
    }

    private var statusSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                ProviderBrandMark(kind: provider.kind, size: 32)
                VStack(alignment: .leading, spacing: 3) {
                    Text(machine).font(.geist(size: 17, weight: .medium))
                    let version = provider.version.flatMap { $0.isEmpty ? nil : " · v\($0)" } ?? ""
                    Text(provider.availabilityLabel + version).font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                }
                Spacer()
                ScuttleSwitch(isOn: provider.enabled != false) {
                    Task { await toggleProvider() }
                }
                .disabled(busy)
                .accessibilityLabel("Enable \(provider.displayName)")
            }
            if let message = provider.message, !message.isEmpty {
                Text(message).font(.geist(.footnote)).foregroundStyle(palette.warning)
            }
            if let hint = provider.setupHint, !hint.isEmpty {
                Text(hint).font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
            }
        }
        .padding(.horizontal, 4)
    }

    private func toggleProvider() async {
        busy = true
        error = nil
        defer { busy = false }

        do {
            _ = try await store.updateProvider(
                id: providerId, patch: ProviderConfigPatch(enabled: provider.enabled == false),
                environmentId: environmentId)
        } catch {
            self.error = error.localizedDescription
        }
    }

    @ViewBuilder
    private var accountStatus: some View {
        if let authFailure {
            Button {
                Task { await refreshAuth() }
            } label: {
                HStack {
                    Text("Account unavailable").foregroundStyle(palette.fgSubtle)
                    Spacer()
                    ScuttleIcon(.refresh, size: 14)
                    Text("Retry").fontWeight(.medium)
                }
                .font(.geist(.subheadline))
                .padding(14)
                .contentShape(Rectangle())
            }
            .buttonStyle(RowButtonStyle())
            .accessibilityHint(authFailure)
        } else {
            HStack {
                Text("Account").foregroundStyle(palette.fgSubtle)
                Spacer()
                if let auth {
                    Text(authSummary(auth)).fontWeight(.medium)
                } else {
                    ActivitySpinner(size: 13)
                        .accessibilityLabel("Loading account status")
                }
            }
            .font(.geist(.subheadline))
        }
    }

    @ViewBuilder
    private func authSection(_ provider: ProviderSnapshot) -> some View {
        GroupedSection(title: "Authentication") {
            VStack(alignment: .leading, spacing: 12) {
                accountStatus

                if let auth {
                    if let session = auth.login {
                        loginSessionView(session)
                    } else if auth.capabilities.login.kind != "none" {
                        Button(busy ? "Starting sign-in…" : "Sign in to \(provider.displayName)") {
                            Task { await startLogin() }
                        }
                        .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
                        .disabled(busy)
                    }

                    if let spec = auth.capabilities.apiKey {
                        Divider().overlay(palette.hairline)
                        if let existing = auth.apiKey {
                            HStack {
                                Text("\(spec.label): \(existing.masked)")
                                    .font(.geist(.caption, mono: true)).foregroundStyle(palette.fgSubtle)
                                Spacer()
                                Button("Remove") { Task { await removeKey() } }
                                    .font(.geist(.caption, weight: .medium)).foregroundStyle(palette.danger)
                            }
                        }
                        SecureField(spec.placeholder, text: $apiKey)
                            .textFieldStyle(.plain).font(.geist(.subheadline, mono: true))
                            .padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        Button("Save API key") { Task { await saveKey() } }
                            .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
                            .disabled(busy || apiKey.trimmingCharacters(in: .whitespacesAndNewlines).count < 8)
                    }

                    if auth.capabilities.signOut, auth.status.kind == "connected" {
                        Divider().overlay(palette.hairline)
                        Button("Sign out provider") { Task { await signOutProvider() } }
                            .font(.geist(.subheadline)).foregroundStyle(palette.danger)
                    }
                }
            }
            .padding(authFailure == nil ? 14 : 0)
        }
        .animation(reduceMotion ? nil : .smooth(duration: 0.24), value: auth != nil)
    }

    @ViewBuilder
    private func loginSessionView(_ session: ProviderLoginSession) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let message = session.state.message, !message.isEmpty {
                Text(message).font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
            }
            if let code = session.state.code, !code.isEmpty {
                HStack {
                    Text(code).font(.geist(.headline, weight: .semibold, mono: true))
                    Spacer()
                    Button("Copy") { copyText(code) }.font(.geist(.caption, weight: .medium)).foregroundStyle(palette.accentText)
                }
                .padding(10).background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            if let urlString = session.state.url, let url = URL(string: urlString) {
                Link("Open sign-in page", destination: url)
                    .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
            }
            if session.state.acceptsCode == true {
                TextField("Paste verification code", text: $loginCode)
                    .textFieldStyle(.plain).font(.geist(.subheadline, mono: true))
                    .padding(10).background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                Button("Submit code") { Task { await submitCode(session.id) } }
                    .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
                    .disabled(busy || loginCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            HStack(spacing: 14) {
                Button("Check status") { Task { await pollLogin(session.id) } }
                    .font(.geist(.footnote, weight: .medium)).foregroundStyle(palette.accentText)
                Button("Cancel") { Task { await cancelLogin(session.id) } }
                    .font(.geist(.footnote)).foregroundStyle(palette.danger)
            }
        }
    }

    private func configSection(_ provider: ProviderSnapshot) -> some View {
        let models = provider.models ?? []
        return GroupedSection(title: "Configuration") {
            VStack(alignment: .leading, spacing: 12) {
                if !models.isEmpty {
                    Menu {
                        ForEach(models.prefix(80)) { model in
                            Button(model.displayName) { defaultModel = model.id }
                        }
                    } label: {
                        HStack {
                            Text("Default model")
                            Spacer()
                            Text(models.first { $0.id == defaultModel }?.displayName ?? (defaultModel.isEmpty ? "Auto" : defaultModel))
                                .foregroundStyle(palette.fgSubtle).lineLimit(1)
                            ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
                        }
                        .font(.geist(.subheadline))
                    }
                    .buttonStyle(MenuPressStyle())
                }

                Menu {
                    Button("Default") { defaultEffort = "" }
                    ForEach(["low", "medium", "high", "xhigh", "max"], id: \.self) { level in
                        Button(level.capitalized) { defaultEffort = level }
                    }
                } label: {
                    HStack {
                        Text("Default effort")
                        Spacer()
                        Text(defaultEffort.isEmpty ? "Default" : defaultEffort.capitalized)
                            .foregroundStyle(palette.fgSubtle)
                        ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
                    }
                    .font(.geist(.subheadline))
                }
                .buttonStyle(MenuPressStyle())

                Divider().overlay(palette.hairline)
                field("Binary path", text: $binaryPath, placeholder: "Auto-detected on PATH")
                field("Launch args", text: $launchArgs, placeholder: "Optional flags")
                Button(busy ? "Saving…" : "Save configuration") { Task { await saveConfig() } }
                    .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
                    .disabled(busy)
            }
            .padding(14)
        }
    }

    private func field(_ label: String, text: Binding<String>, placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
            TextField(placeholder, text: text)
                .textFieldStyle(.plain).font(.geist(.subheadline, mono: true))
                .autocorrectionDisabled()
                .padding(10)
                .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
    }

    private func syncFields() {
        binaryPath = provider.binaryPath ?? ""
        launchArgs = provider.launchArgs ?? ""
        defaultModel = provider.defaultModel ?? ""
        defaultEffort = provider.defaultEffort ?? ""
    }

    private func authSummary(_ auth: ProviderAuthInfo) -> String {
        switch auth.status.kind {
        case "connected":
            if let acct = auth.status.account, !acct.isEmpty { return acct }
            return auth.status.method == "api_key" ? "API key" : "Connected"
        case "signed_out": return "Signed out"
        case "not_installed": return "Not installed"
        case "disabled": return "Disabled"
        case "error": return auth.status.message ?? "Error"
        default: return auth.status.kind.capitalized
        }
    }

    private func refreshAuth() async {
        authFailure = nil

        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            auth = try await client.getProviderAuth(id: providerId)
        } catch {
            guard !Task.isCancelled else { return }

            if auth == nil {
                authFailure = error.localizedDescription
            } else {
                self.error = error.localizedDescription
            }
        }
    }

    private func startLogin() async {
        busy = true; error = nil; notice = nil; defer { busy = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            let session = try await client.startProviderLogin(id: providerId)
            await refreshAuth()
            if session.state.kind == "connected" {
                _ = try? await store.refreshProviders(environmentId: environmentId)
                notice = "Signed in."
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func pollLogin(_ sessionId: String) async {
        busy = true; error = nil; defer { busy = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            let session = try await client.getProviderLogin(id: providerId, sessionId: sessionId)
            await refreshAuth()
            if session.state.kind == "connected" {
                _ = try? await store.refreshProviders(environmentId: environmentId)
                notice = "Connected."
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func submitCode(_ sessionId: String) async {
        busy = true; error = nil; defer { busy = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            _ = try await client.submitProviderLoginCode(
                id: providerId, sessionId: sessionId, code: loginCode.trimmingCharacters(in: .whitespacesAndNewlines))
            loginCode = ""
            await refreshAuth()
            _ = try? await store.refreshProviders(environmentId: environmentId)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func cancelLogin(_ sessionId: String) async {
        busy = true; error = nil; defer { busy = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            _ = try await client.cancelProviderLogin(id: providerId, sessionId: sessionId)
            await refreshAuth()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func saveKey() async {
        busy = true; error = nil; notice = nil; defer { busy = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            let res = try await client.saveProviderApiKey(
                id: providerId, apiKey: apiKey.trimmingCharacters(in: .whitespacesAndNewlines))
            if res.kind == "saved" {
                apiKey = ""
                auth = res.info
                _ = try? await store.refreshProviders(environmentId: environmentId)
                notice = "API key saved."
            } else {
                error = res.message ?? "API key was rejected."
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func removeKey() async {
        busy = true; error = nil; defer { busy = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            auth = try await client.removeProviderApiKey(id: providerId)
            _ = try? await store.refreshProviders(environmentId: environmentId)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func signOutProvider() async {
        busy = true; error = nil; defer { busy = false }
        do {
            let client = try await store.environmentClient(environmentId: environmentId)
            auth = try await client.signOutProvider(id: providerId)
            _ = try? await store.refreshProviders(environmentId: environmentId)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func saveConfig() async {
        busy = true; error = nil; notice = nil; defer { busy = false }
        do {
            _ = try await store.updateProvider(
                id: providerId,
                patch: ProviderConfigPatch(
                    binaryPath: binaryPath,
                    launchArgs: launchArgs,
                    defaultModel: defaultModel.isEmpty ? nil : defaultModel,
                    defaultEffort: defaultEffort.isEmpty ? nil : defaultEffort
                ), environmentId: environmentId)
            notice = "Configuration saved."
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func removeProvider() async {
        busy = true; error = nil; defer { busy = false }
        do {
            try await store.deleteProvider(id: providerId, environmentId: environmentId)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func copyText(_ text: String) {
        #if os(iOS)
        UIPasteboard.general.string = text
        #endif
    }
}
