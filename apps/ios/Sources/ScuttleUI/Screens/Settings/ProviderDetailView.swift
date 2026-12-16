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
                ProviderOverview(store: store, provider: provider, environmentId: id, machine: name(id))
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
                    .accessibilityLabel("Inspect on another environment")
                }
            }
        }
    }

    private func name(_ id: String) -> String {
        store.environments.first { $0.id == id }.map(prefs.name) ?? "Disconnected machine"
    }
}

private struct ProviderOverview: View {
    let store: ScuttleStore
    let provider: ProviderSnapshot
    let environmentId: String
    let machine: String

    @Environment(\.palette) private var palette
    @State private var auth: ProviderAuthInfo?
    @State private var authFailure: String?

    var body: some View {
        let models = provider.models ?? []

        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                GroupedSection {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 14) {
                            ProviderBrandMark(kind: provider.kind, size: 32)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(machine)
                                    .font(.geist(size: 17, weight: .medium))
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                let version = provider.version.flatMap { $0.isEmpty ? nil : " · v\($0)" } ?? ""
                                Text(provider.availabilityLabel + version)
                                    .font(.geist(.footnote))
                                    .foregroundStyle(palette.fgSubtle)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 8)
                            Text(provider.enabled != false ? "Enabled" : "Disabled")
                                .font(.geist(.caption, weight: .medium))
                                .foregroundStyle(provider.enabled != false ? palette.success : palette.fgSubtle)
                        }
                        if let message = provider.message, !message.isEmpty {
                            Text(message).font(.geist(.footnote)).foregroundStyle(palette.warning)
                        }
                        if let hint = provider.setupHint, !hint.isEmpty {
                            Text(hint).font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
                        }
                    }
                    .padding(14)
                }

                GroupedSection(title: "Status") {
                    detailRow("Account") {
                        if let auth {
                            Text(authSummary(auth))
                                .foregroundStyle(palette.fgSubtle)
                                .lineLimit(1)
                                .truncationMode(.tail)
                        } else if authFailure != nil {
                            Text("Unavailable").foregroundStyle(palette.fgSubtle)
                        } else {
                            ActivitySpinner(size: 13)
                                .accessibilityLabel("Loading account status")
                        }
                    }
                    if let defaultModel = provider.defaultModel, !defaultModel.isEmpty {
                        Hairline(leadingInset: 14)
                        let label = models.first { $0.id == defaultModel }?.displayName ?? defaultModel
                        detailRow("Default model") {
                            Text(label)
                                .foregroundStyle(palette.fgSubtle)
                                .lineLimit(1)
                                .truncationMode(.tail)
                        }
                    }
                    if let defaultEffort = provider.defaultEffort, !defaultEffort.isEmpty {
                        Hairline(leadingInset: 14)
                        detailRow("Default effort") {
                            Text(defaultEffort.capitalized).foregroundStyle(palette.fgSubtle)
                        }
                    }
                    if let binaryPath = provider.binaryPath, !binaryPath.isEmpty {
                        Hairline(leadingInset: 14)
                        detailRow("Binary") {
                            Text(binaryPath)
                                .font(.geist(.caption, mono: true))
                                .foregroundStyle(palette.fgSubtle)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                    }
                }

                if !models.isEmpty {
                    GroupedSection(title: "Models (\(models.count))") {
                        ForEach(Array(models.prefix(80).enumerated()), id: \.element.id) { idx, model in
                            if idx > 0 { Hairline(leadingInset: 14) }
                            VStack(alignment: .leading, spacing: 2) {
                                Text(model.displayName)
                                    .font(.geist(.subheadline, weight: .medium))
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                Text(model.id)
                                    .font(.geist(.caption2, mono: true))
                                    .foregroundStyle(palette.fgSubtle)
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                        }
                    }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .task { await refreshAuth() }
    }

    private func detailRow<Value: View>(_ title: String, @ViewBuilder value: () -> Value) -> some View {
        HStack(spacing: 8) {
            Text(title)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            Spacer(minLength: 12)
            value()
        }
        .font(.geist(.subheadline))
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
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
            auth = try await client.getProviderAuth(id: provider.id)
        } catch {
            guard !Task.isCancelled else { return }
            authFailure = error.localizedDescription
        }
    }
}
