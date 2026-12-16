import ScuttleCore
import SwiftUI

struct EnvironmentsSheet: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var pairing = false
    @State private var direct = false
    @State private var removing: LinkedEnvironment?
    @State private var renaming: LinkedEnvironment?
    @State private var name = ""

    var body: some View {
        SheetScaffold(
            title: "Environments", subtitle: "\(store.onlineEnvironmentCount) of \(store.environments.count) online",
            usesActionList: true
        ) {
            ForEach(store.environments) { env in
                machine(env)
            }
            if let error = store.environmentsError {
                Text(error).foregroundStyle(palette.warning).font(.geist(.caption))
            }
            pairingActions.padding(.vertical, 16)
        }
        .refreshable { await store.reconnectAll() }
        .sheet(isPresented: $pairing) {
            PairMachineSheet(store: store).scuttleSheet(palette: palette, size: .fitted)
        }
        .sheet(isPresented: $direct) {
            AddDirectURLSheet(store: store).scuttleSheet(palette: palette, size: .fitted)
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
        MachineRow(
            environment: env,
            transport: store.connections[env.id]?.transport,
            onReconnect: { Task { await store.reconnectEnvironment(env.id) } }
        )
            .contextMenu { actions(env) }
            .swipeActions(allowsFullSwipe: false) {
                Button("Reconnect", systemImage: "arrow.clockwise") {
                    Task { await store.reconnectEnvironment(env.id) }
                }
                .tint(palette.accent)
                Button("Remove", systemImage: "trash") { removing = env }
                    .tint(.red)
                Button("Rename", systemImage: "pencil") { rename(env) }
                    .tint(.gray)
                if env.isCustomDirect != true {
                    Button("Update", systemImage: "arrow.down.circle") {
                        Task { await store.requestEnvironmentUpdate(env.id) }
                    }
                    .tint(palette.accent)
                }
            }
    }

    private func rename(_ env: LinkedEnvironment) {
        name = prefs.name(env)
        renaming = env
    }

    @ViewBuilder private func actions(_ env: LinkedEnvironment) -> some View {
        Button {
            Task { await store.reconnectEnvironment(env.id) }
        } label: {
            Label("Reconnect", icon: .refresh).frame(width: 44, height: 44)
        }
        Button {
            rename(env)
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
