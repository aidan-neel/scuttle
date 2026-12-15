import ScuttleCore
import SwiftUI

struct EnvironmentsSheet: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var pairing = false
    @State private var direct = false
    @State private var removing: LinkedEnvironment?
    @State private var renaming: LinkedEnvironment?
    @State private var name = ""

    var body: some View {
        SheetScaffold(
            title: "Environments", subtitle: "\(store.onlineEnvironmentCount) of \(store.environments.count) online"
        ) {
            VStack(spacing: 16) {
                if !store.environments.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(store.environments) { env in
                            if env.id != store.environments.first?.id { Hairline(leadingInset: 58) }
                            machine(env)
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .scuttleRaisedCard(cornerRadius: 14)
                }
                if let error = store.environmentsError {
                    Text(error).foregroundStyle(palette.warning).font(.geist(.caption))
                }
                pairingActions
            }
        }
        .refreshable { await store.refreshAccountAndWorkspaces() }
        .sheet(isPresented: $pairing) {
            PairMachineSheet(store: store).scuttleSheet(palette: palette, detents: [.large])
        }
        .sheet(isPresented: $direct) {
            AddDirectURLSheet(store: store).scuttleSheet(palette: palette, detents: [.large])
        }
        .confirmationDialog(
            "Remove \(removing?.name ?? "machine")?",
            isPresented: Binding(
                get: { removing != nil }, set: { if !$0 { removing = nil } }
            ), titleVisibility: .visible, presenting: removing
        ) { env in
            Button("Remove machine", role: .destructive) { Task { await store.removeEnvironment(env.id) } }
        }
        .alert(
            "Rename machine",
            isPresented: Binding(
                get: { renaming != nil }, set: { if !$0 { renaming = nil } }
            ), presenting: renaming
        ) { env in
            TextField("Name", text: $name)
            Button("Save") { prefs.rename(env, to: name) }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var pairingActions: some View {
        HStack(spacing: 10) {
            Button {
                pairing = true
            } label: {
                Label("Pair a machine", icon: .scan)
                    .font(.geist(size: 14.5, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .foregroundStyle(palette.onPrimary)
                    .scuttlePrimaryButton(in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            }
            .buttonStyle(PressableStyle(pressedScale: 0.96))
            Button {
                direct = true
            } label: {
                Text("Add by URL")
                    .font(.geist(size: 14.5, weight: .medium))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .foregroundStyle(palette.fg)
                    .scuttleRaisedButton(in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            }
            .buttonStyle(PressableStyle(pressedScale: 0.96))
        }
    }

    private func machine(_ env: LinkedEnvironment) -> some View {
        SwipeRow {
            Button {
                Task {
                    await store.selectEnvironment(env.id)
                    dismiss()
                }
            } label: {
                MachineRow(
                    environment: env, transport: store.connections[env.id]?.transport,
                    isActive: env.id == store.activeEnvironmentId)
            }
            .buttonStyle(RowButtonStyle())
            .contextMenu { actions(env) }
        } actions: {
            actions(env)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private func actions(_ env: LinkedEnvironment) -> some View {
        Button {
            name = prefs.name(env)
            renaming = env
        } label: {
            Label("Rename", icon: .pencil).frame(width: 44, height: 44)
        }
        Button {
            Task { await store.requestEnvironmentUpdate(env.id) }
        } label: {
            Label("Request update", icon: .arrowDownCircle).frame(width: 44, height: 44)
        }
        .disabled(env.isCustomDirect == true)
        Button(role: .destructive) {
            removing = env
        } label: {
            Label("Remove", icon: .trash).frame(width: 44, height: 44)
        }
    }
}
