import ScuttleCore
import SwiftUI

struct CloudOfflineThreadView: View {
    let store: ScuttleStore
    let threadId: String
    let cloudThread: CloudThread
    let cloudAgent: CloudAgent?
    let leading: HeaderLeading
    let badgeCount: Int
    let onLeading: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var moving = false

    private var machine: ResolvedEnvironment {
        ResolvedEnvironment(
            store: store, prefs: prefs, hostId: cloudThread.environmentId,
            binding: cloudThread.environmentBinding
        )
    }

    private var title: String {
        cloudAgent?.name ?? cloudThread.title
    }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    offlineBanner
                    moveButton
                    if let summary = summaryText {
                        summaryCard(summary)
                    }
                    content
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 28)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            CanvasHeader(leading: leading, badgeCount: badgeCount, onLeading: onLeading) {
                HeaderTitle(title: title, bot: cloudAgent?.asAgentItem) {}
            }
        }
        .background(palette.canvas.ignoresSafeArea())
        .task(id: threadId) {
            guard store.cloudThreadDetails[threadId] == nil else { return }
            _ = try? await store.loadCloudThreadDetail(threadId: threadId)
        }
        .sheet(isPresented: $moving) {
            CloudMoveEnvironmentSheet(store: store, cloudThread: cloudThread, cloudAgent: cloudAgent)
                .environment(prefs)
                .scuttleSheet(palette: palette, size: .fitted)
        }
    }

    private var offlineBanner: some View {
        HStack(alignment: .top, spacing: 10) {
            StatusDot(color: palette.fgSubtle)
                .padding(.top, 3)
            VStack(alignment: .leading, spacing: 3) {
                Text(machine.online
                    ? "\(machine.name ?? "This machine") is syncing"
                    : "\(machine.name ?? "This machine") is offline")
                    .font(.geist(size: 16, weight: .medium))
                    .foregroundStyle(palette.fg)
                Text(machine.online
                    ? "Showing the synced copy while the live thread arrives."
                    : "Showing the last synced copy. Move it to an online machine to continue.")
                    .font(.geist(size: 14))
                    .foregroundStyle(palette.fgSubtle)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.panel.opacity(0.72), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(palette.edge, lineWidth: 0.5)
        }
    }

    private var moveButton: some View {
        Button {
            moving = true
        } label: {
            Text("Move to an online machine…")
        }
        .buttonStyle(PrimaryButtonStyle())
    }

    private var summaryText: String? {
        if let summary = cloudAgent?.lastSummary, !summary.isEmpty { return summary }
        if let summary = cloudThread.activeSummary, !summary.isEmpty { return summary }
        return nil
    }

    private func summaryCard(_ summary: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Summary")
                .font(.geist(size: 13, weight: .medium))
                .foregroundStyle(palette.fgSubtle)
            Text(summary)
                .font(.geist(size: 15.5))
                .foregroundStyle(palette.fg)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.panel.opacity(0.72), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(palette.edge, lineWidth: 0.5)
        }
    }

    @ViewBuilder private var content: some View {
        if let detail = store.cloudThreadDetails[threadId] {
            if detail.turns.isEmpty {
                Text("No synced turns yet.")
                    .font(.geist(size: 15))
                    .foregroundStyle(palette.fgSubtle)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                VStack(alignment: .leading, spacing: 18) {
                    ForEach(detail.turns) { cloudTurn in
                        CloudTurnReadOnlyView(turn: cloudTurn)
                    }
                }
            }
        } else if let error = store.cloudThreadErrors[threadId] {
            Label(error, icon: .dangerCircle)
                .font(.geist(size: 15))
                .foregroundStyle(palette.danger)
        } else {
            HStack(spacing: 8) {
                ActivitySpinner(size: 13, color: palette.fgSubtle)
                Text("Loading synced turns")
                    .font(.geist(size: 15))
                    .foregroundStyle(palette.fgSubtle)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
        }
    }
}

private struct CloudTurnReadOnlyView: View {
    let turn: CloudTurn
    @Environment(\.palette) private var palette

    var body: some View {
        let item = turn.asThreadTurn
        VStack(alignment: .leading, spacing: 10) {
            if !item.userMessage.isEmpty {
                Text(verbatim: item.userMessage)
                    .font(.geist(size: 17))
                    .foregroundStyle(palette.fg)
                    .lineSpacing(3)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(palette.bubble, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding(.leading, 32)
            }
            if !item.assistantMessage.isEmpty {
                MarkdownView(text: item.assistantMessage)
            }
            if let error = item.error, !error.isEmpty {
                Label(error, icon: .dangerCircle)
                    .font(.geist(size: 15))
                    .foregroundStyle(palette.danger)
            }
        }
    }
}

struct CloudMoveEnvironmentSheet: View {
    let store: ScuttleStore
    let cloudThread: CloudThread
    let cloudAgent: CloudAgent?

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var selectedTargetId: String? = nil
    @State private var targetCwd: String
    @State private var isBusy = false
    @State private var errorMessage: String? = nil

    init(store: ScuttleStore, cloudThread: CloudThread, cloudAgent: CloudAgent?) {
        self.store = store
        self.cloudThread = cloudThread
        self.cloudAgent = cloudAgent
        _targetCwd = State(initialValue: cloudThread.cwd ?? "")
    }

    private var agentToMove: CloudAgent? {
        guard let cloudAgent, cloudAgent.primaryThreadId == cloudThread.id else { return nil }
        return cloudAgent
    }

    private var destinations: [LinkedEnvironment] {
        store.environments.filter { env in
            env.isOnline && env.id != cloudThread.environmentId
        }
    }

    private var resolvedTargetId: String? {
        selectedTargetId ?? destinations.first?.id
    }

    private var subjectName: String {
        agentToMove?.name ?? cloudThread.title
    }

    var body: some View {
        SheetScaffold(
            title: "Move \(subjectName)",
            subtitle: "Moves the synced thread without needing the old machine online."
        ) {
            VStack(alignment: .leading, spacing: 16) {
                GroupedSection(title: "Destination") {
                    if destinations.isEmpty {
                        Text("No online machines are available.")
                            .font(.geist(size: 15))
                            .foregroundStyle(palette.fgSubtle)
                            .padding(14)
                    } else {
                        ForEach(Array(destinations.enumerated()), id: \.element.id) { index, destination in
                            if index > 0 { Hairline(leadingInset: 48) }
                            Button {
                                Haptics.selection(enabled: store.preferences.hapticsEnabled)
                                selectedTargetId = destination.id
                            } label: {
                                HStack(spacing: 10) {
                                    StatusDot(color: destination.isOnline ? palette.success : palette.fgSubtle)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(prefs.name(destination))
                                            .font(.geist(size: 16, weight: .medium))
                                            .foregroundStyle(palette.fg)
                                            .lineLimit(1)
                                        Text("\(destination.hostname) · \(destination.osDisplayName)")
                                            .font(.geist(size: 13, mono: true))
                                            .foregroundStyle(palette.fgSubtle)
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    ScuttleIcon(.check, size: 17)
                                        .foregroundStyle(palette.accentText)
                                        .opacity(resolvedTargetId == destination.id ? 1 : 0)
                                }
                                .padding(.horizontal, 14)
                                .frame(minHeight: 50)
                            }
                            .buttonStyle(RowButtonStyle())
                        }
                    }
                }

                ScuttleField(
                    placeholder: "Workspace folder (optional, e.g. ~/repo)",
                    text: $targetCwd,
                    kind: .url,
                    icon: .folder
                )

                if let errorMessage {
                    Label(errorMessage, icon: .dangerCircle)
                        .font(.geist(size: 14.5))
                        .foregroundStyle(palette.warning)
                }

                Button {
                    Task { await move() }
                } label: {
                    Text(isBusy ? "Moving…" : "Move here")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(isBusy || resolvedTargetId == nil)
            }
        }
    }

    private func move() async {
        guard !isBusy, let destination = destinations.first(where: { $0.id == resolvedTargetId }) else {
            return
        }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        let trimmed = targetCwd.trimmingCharacters(in: .whitespacesAndNewlines)
        let cwd = trimmed.isEmpty ? nil : trimmed
        do {
            if let agentToMove {
                try await store.swapCloudAgentEnvironment(
                    agentId: agentToMove.id,
                    targetEnvironmentId: destination.id,
                    targetCwd: cwd
                )
            } else {
                try await store.swapCloudThreadEnvironment(
                    threadId: cloudThread.id,
                    targetEnvironmentId: destination.id,
                    targetCwd: cwd
                )
            }
            Haptics.success(enabled: store.preferences.hapticsEnabled)
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}
