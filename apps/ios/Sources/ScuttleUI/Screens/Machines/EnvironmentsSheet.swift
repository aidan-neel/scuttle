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
                    .padding(.vertical, 4)
                    .background(palette.canvas)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                if let error = store.environmentsError {
                    Text(error).foregroundStyle(palette.warning).font(.caption)
                }
                pairingActions
                Text("Signed-in machines pair automatically. Direct stays on your network. Relay works anywhere.")
                    .multilineTextAlignment(.center).font(.caption).foregroundStyle(palette.fgSubtle)
            }
        }
        .refreshable { await store.refreshEnvironments() }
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
        HStack(spacing: 8) {
            Button {
                pairing = true
            } label: {
                Label("Pair a machine", systemImage: "qrcode")
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .foregroundStyle(palette.onPrimary)
                    .background(palette.primaryFill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            Button {
                direct = true
            } label: {
                Text("Add by URL").padding(.horizontal, 16).frame(minHeight: 46)
                    .foregroundStyle(palette.fg)
                    .background(
                        palette.edgeInk.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
        }
        .font(.subheadline.weight(.semibold)).buttonStyle(PressableStyle())
    }

    private func machine(_ env: LinkedEnvironment) -> some View {
        SwipeRow {
            Button {
                Haptics.selection(enabled: store.preferences.hapticsEnabled)
                Task {
                    await store.selectEnvironment(env.id)
                    dismiss()
                }
            } label: {
                MachineRow(
                    environment: env, transport: store.connections[env.id]?.transport,
                    isActive: env.id == store.activeEnvironmentId, autoPaired: autoPaired(env))
            }
            .buttonStyle(RowButtonStyle())
            .contextMenu { actions(env) }
        } actions: {
            actions(env)
        }
        .buttonStyle(.plain)
    }

    private func autoPaired(_ env: LinkedEnvironment) -> Bool {
        guard case .signedIn = store.auth, env.isCustomDirect != true else { return false }
        return env.os == "darwin" || env.os == "win32"
    }

    @ViewBuilder private func actions(_ env: LinkedEnvironment) -> some View {
        Button {
            name = prefs.name(env)
            renaming = env
        } label: {
            Label("Rename", systemImage: "pencil").frame(width: 44, height: 44)
        }
        Button {
            Task { await store.requestEnvironmentUpdate(env.id) }
        } label: {
            Label("Request update", systemImage: "arrow.down.circle").frame(width: 44, height: 44)
        }
        .disabled(env.isCustomDirect == true)
        Button(role: .destructive) {
            removing = env
        } label: {
            Label("Remove", systemImage: "trash").frame(width: 44, height: 44)
        }
    }
}
