import ScuttleCore
import SwiftUI

struct ProvidersSettingsView: View {
    let store: ScuttleStore

    private struct Selection: Hashable {
        let key: ProviderCatalog.Key
        let environmentId: String
    }

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var selection: Selection?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let targets = WorkspacePool(store).targets
        let catalog = ProviderCatalog(targets)

        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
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
                    section("Unavailable", rows: catalog.rows.filter { !$0.primary.provider.isReady })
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
            ToolbarItem(placement: .primaryAction) {
                Button { Task { await refreshAll() } } label: {
                    if busy {
                        ActivitySpinner(size: 16)
                    } else {
                        ScuttleIcon(.refresh, size: 18)
                    }
                }
                .disabled(busy)
                .accessibilityLabel("Refresh providers")
            }
        }
        .refreshable { await refreshAll() }
        .navigationDestination(item: $selection) { item in
            let hosts = catalog.rows.first { $0.id == item.key }?.hosts ?? []
            ProviderDetailView(store: store, providerId: item.key.provider,
                               environmentId: item.environmentId, hosts: hosts)
                .id(item)
        }
    }

    @ViewBuilder
    private func section(_ title: String, rows: [ProviderCatalog.Row]) -> some View {
        if !rows.isEmpty {
            GroupedSection(title: title) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { idx, row in
                    if idx > 0 { Hairline(leadingInset: 14) }
                    let provider = row.primary.provider
                    Button {
                        selection = Selection(key: row.id, environmentId: row.primary.environmentId)
                    } label: {
                        HStack(spacing: 14) {
                            ProviderBrandMark(kind: provider.kind, size: 26)
                            Text(provider.displayName)
                                .font(.geist(size: 17, weight: .medium))
                                .lineLimit(1)
                                .truncationMode(.tail)
                                .layoutPriority(1)
                            Spacer(minLength: 8)
                            Text(provider.isReady ? "\(row.modelCount) \(row.modelCount == 1 ? "model" : "models")"
                                 : provider.availabilityLabel)
                                .font(.geist(size: 14))
                                .foregroundStyle(palette.fgSubtle)
                                .lineLimit(1)
                            ScuttleIcon(.chevronRight, size: 15).foregroundStyle(palette.fgFaint)
                        }
                        .padding(.horizontal, 14)
                        .frame(minHeight: 56)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(RowButtonStyle())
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
