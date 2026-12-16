import ScuttleCore
import SwiftUI

struct ConnectionRecovery: View {
    let store: ScuttleStore
    var threadID: String?
    var retryChat: String?
    var manage: (() -> Void)?
    var compact = false

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var retrying = false
    @State private var lastNotice: Notice?

    private struct Notice: Equatable {
        let title: String
        let hint: String
        let detail: String?
    }

    private var poolUnavailable: Bool {
        manage != nil && store.environments.count > 1 && WorkspaceAvailability(store) == .unavailable
    }

    private var title: String {
        if store.environmentsError != nil && threadID == nil { return "Can’t refresh machines" }
        if poolUnavailable { return "No machines reachable" }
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
        if poolUnavailable { return "Open Scuttle on a linked machine to reconnect." }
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

    private func retry() {
        retrying = true
        let id = store.activeEnvironmentId
        let chat = threadID ?? retryChat

        Task {
            defer { retrying = false }
            if let id {
                await store.reconnectEnvironment(id)
            } else {
                await store.reconnectAll()
            }

            guard id == store.activeEnvironmentId, let chat, store.threadDetails[chat]?.error != nil else { return }
            await store.openThread(chat)
        }
    }

    private var updating: Bool {
        if retrying || store.environmentsLoading || store.activeConnection?.refreshing == true { return true }
        return manage != nil && store.environmentsError == nil && WorkspaceAvailability(store) == .available
    }

    var body: some View {
        let current = Notice(title: title, hint: hint, detail: detail)
        let notice = lastNotice ?? current

        Group {
            if compact, let manage {
                banner(notice.title, manage: manage)
            } else {
                card(notice)
            }
        }
        .buttonStyle(PressableStyle(pressedScale: 0.96))
        .font(.geist(size: 15, weight: .medium)).foregroundStyle(palette.fg)
        .onChange(of: updating ? nil : current, initial: true) { _, settled in
            if let settled { lastNotice = settled }
        }
    }

    private func banner(_ title: String, manage: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Button(action: manage) {
                HStack(spacing: 9) {
                    ScuttleIcon(.servers, size: 18).foregroundStyle(palette.warning)
                    Text(title).lineLimit(2)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .accessibilityHint("Opens Environments")
            retryButton
        }
        .padding(.leading, 14)
        .padding(.trailing, 8)
        .padding(.vertical, 4)
        .background(palette.raised, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func card(_ notice: Notice) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 11) {
                ScuttleIcon(.servers, size: 19)
                    .foregroundStyle(palette.warning)
                    .frame(width: 36, height: 36)
                    .background(palette.warning.opacity(0.1), in: Circle())
                Text(notice.title).font(.geist(size: 17, weight: .medium))
                    .foregroundStyle(palette.fg).fixedSize(horizontal: false, vertical: true)
            }
            Text(notice.hint).font(.geist(.subheadline)).foregroundStyle(palette.fgMuted)
                .fixedSize(horizontal: false, vertical: true)
            if let detail = notice.detail, detail != notice.title, detail != notice.title + "." {
                DisclosureGroup("Details") {
                    Text(detail).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).tint(palette.fgSubtle)
            }
            HStack(spacing: 18) {
                retryButton
                if let manage { Button("Environments", action: manage) }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.raised, in: RoundedRectangle(cornerRadius: 19, style: .continuous))
    }

    private var retryButton: some View {
        Button(action: retry) {
            HStack(spacing: 7) {
                ZStack {
                    if retrying { ActivitySpinner(size: 14) } else { ScuttleIcon(.refresh, size: 15) }
                }
                .frame(width: 16, height: 16)
                Text("Reconnect")
            }
            .padding(.horizontal, 14).frame(height: 38)
            .background(palette.chipFill, in: Capsule())
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .disabled(retrying)
        .accessibilityLabel(retrying ? "Reconnecting" : "Reconnect")
    }
}
