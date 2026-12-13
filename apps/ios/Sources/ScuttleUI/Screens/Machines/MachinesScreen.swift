import ScuttleCore
import SwiftUI

struct MachinesScreen: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var presentedSheet: MachineSheet?

    var body: some View {
        ScuttleScroll {
            VStack(alignment: .leading, spacing: 14) {
                headerStrip
                    .padding(.horizontal, 16)

                if store.environments.isEmpty {
                    InboxEmptyState(
                        title: "No machines yet",
                        message: "Run scuttle pair on a computer to link it to this phone.",
                        actionTitle: "Pair Machine",
                        action: { presentedSheet = .pair }
                    )
                } else {
                    machineList
                        .padding(.horizontal, 16)
                }

                Color.clear.frame(height: 120)
            }
            .padding(.top, 6)
        }
        .background(palette.canvas.ignoresSafeArea())
        .safeAreaInset(edge: .top, spacing: 0) { topBar }
        .refreshable { await store.refreshEnvironments() }
        .sheet(item: $presentedSheet) { sheet in
            sheetContent(sheet)
                .scuttleSheet(palette: palette, detents: sheet == .switcher ? [.medium, .large] : [.large])
        }
    }

    private var topBar: some View {
        ChromeTopBar {
            EnvironmentCapsule(store: store) { presentedSheet = .switcher }
        } trailing: {
            GlassIconButton(systemImage: "plus", accessibilityLabel: "Pair a machine") {
                Haptics.tap(enabled: store.preferences.hapticsEnabled)
                presentedSheet = .pair
            }
        }
    }

    private var headerStrip: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Machines")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                Spacer()
                Text("\(store.onlineEnvironmentCount) of \(store.environments.count) online")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.fgFaint)
                    .monospacedDigit()
            }
            .padding(.horizontal, 6)

            HStack(spacing: 8) {
                ActionPill(title: "Pair Machine", systemImage: "link") { presentedSheet = .pair }
                ActionPill(title: "Direct URL", systemImage: "network") { presentedSheet = .directURL }
                Spacer(minLength: 0)
            }

            if let error = store.environmentsError {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.warning)
                    .padding(.horizontal, 4)
            }
        }
    }

    private var machineList: some View {
        GroupedSection(footer: "Run scuttle pair on a computer to get an 8-character code. Direct routes are tried first; the relay takes over when they fail.") {
            ForEach(Array(store.environments.enumerated()), id: \.element.id) { index, environment in
                if index > 0 {
                    Hairline(leadingInset: 62)
                }
                Button {
                    select(environment)
                } label: {
                    MachineRow(
                        environment: environment,
                        transport: store.connections[environment.id]?.transport,
                        isActive: environment.id == store.activeEnvironmentId
                    )
                }
                .buttonStyle(RowButtonStyle())
                .contextMenu { machineActions(environment) }
            }
        }
    }

    @ViewBuilder
    private func machineActions(_ environment: LinkedEnvironment) -> some View {
        if environment.availableUpdatesCount > 0 {
            Button {
                Task { await store.requestEnvironmentUpdate(environment.id) }
            } label: {
                Label("Update Scuttle", systemImage: "arrow.down.circle")
            }
        }
        Button(role: .destructive) {
            Task { await store.removeEnvironment(environment.id) }
        } label: {
            Label("Remove Machine", systemImage: "trash")
        }
    }

    @ViewBuilder
    private func sheetContent(_ sheet: MachineSheet) -> some View {
        switch sheet {
        case .switcher: EnvironmentSwitcherSheet(store: store)
        case .pair: PairMachineSheet(store: store)
        case .directURL: AddDirectURLSheet(store: store)
        }
    }

    private func select(_ environment: LinkedEnvironment) {
        guard environment.id != store.activeEnvironmentId else { return }
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        Task { await store.selectEnvironment(environment.id) }
    }
}

enum MachineSheet: String, Identifiable, Sendable {
    case switcher, pair, directURL

    var id: String { rawValue }
}
