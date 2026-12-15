import ScuttleCore
import SwiftUI

struct ConnectionRecovery: View {
    let store: ScuttleStore
    var threadID: String?
    var retryChat: String?
    var manage: (() -> Void)?

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var retrying = false

    private var title: String {
        if store.environmentsError != nil && threadID == nil { return "Can’t refresh machines" }
        if store.environments.count > 1 && threadID == nil { return "No machines reachable" }
        guard let machine = store.activeEnvironment else { return "Connection lost" }
        if !machine.isOnline { return "\(prefs.name(machine)) is offline" }
        if store.activeConnection?.transport.route == .offline { return "Can’t reach \(prefs.name(machine))" }
        return threadID == nil ? "Can’t sync \(prefs.name(machine))" : "Can’t refresh this chat"
    }

    private var hint: String {
        if let threadID, store.threadDetails[threadID]?.detail != nil {
            return "Showing saved messages. Reconnect to see the latest replies."
        }
        if store.environmentsError != nil && threadID == nil { return "Check your internet connection and try again." }
        guard let machine = store.activeEnvironment else { return "Check your internet connection and try again." }
        if store.environments.count > 1 && threadID == nil { return "Open Scuttle on a linked machine to reconnect." }
        if machine.isCustomDirect == true { return "Check the server address and make sure it’s reachable from this network." }
        if !machine.isOnline { return "Wake the machine and open Scuttle to reconnect." }
        if machine.relayConnected == false && machine.reachability == nil {
            return "The machine is online but the relay is disconnected. Restart Scuttle there."
        }
        return "Check your connection and try again."
    }

    private var detail: String? {
        if let threadID { return store.threadDetails[threadID]?.error }
        return store.environmentsError ?? store.activeConnection?.lastError
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 11) {
                ScuttleIcon(.servers, size: 19)
                    .foregroundStyle(palette.warning)
                    .frame(width: 36, height: 36)
                    .background(palette.warning.opacity(0.1), in: Circle())
                Text(title).font(.geist(size: 17, weight: .medium))
                    .foregroundStyle(palette.fg).fixedSize(horizontal: false, vertical: true)
            }
            Text(hint).font(.geist(.subheadline)).foregroundStyle(palette.fgMuted)
                .fixedSize(horizontal: false, vertical: true)
            if let detail, detail != title, detail != title + "." {
                DisclosureGroup("Details") {
                    Text(detail).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).tint(palette.fgSubtle)
            }
            HStack(spacing: 18) {
                Button {
                    retrying = true
                    Task {
                        defer { retrying = false }
                        let id = store.activeEnvironmentId
                        await store.refreshAccountAndWorkspaces()
                        guard id == store.activeEnvironmentId else { return }
                        if let chat = threadID ?? retryChat, store.threadDetails[chat]?.error != nil {
                            await store.openThread(chat)
                        }
                    }
                } label: {
                    HStack(spacing: 7) {
                        if retrying { ActivitySpinner(size: 14) } else { ScuttleIcon(.refresh, size: 15) }
                        Text(retrying ? "Retrying…" : "Retry")
                    }
                    .padding(.horizontal, 14).frame(height: 38)
                    .background(palette.chipFill, in: Capsule())
                }
                .disabled(retrying)
                if let manage { Button("Environments", action: manage) }
            }
            .buttonStyle(PressableStyle(pressedScale: 0.96))
            .font(.geist(size: 15, weight: .medium)).foregroundStyle(palette.fg)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.raised, in: RoundedRectangle(cornerRadius: 19, style: .continuous))
    }
}
