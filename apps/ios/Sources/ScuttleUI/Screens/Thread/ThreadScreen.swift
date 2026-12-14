import ScuttleCore
import SwiftUI

struct ThreadScreen: View {
    let store: ScuttleStore
    let threadId: String
    let initialDraft: String
    var badgeCount: Int = 0
    let goBack: () -> Void
    let newThread: () -> Void
    let openSettings: () -> Void
    let manageEnvironments: () -> Void
    let moveEnvironment: (ThreadItem) -> Void
    let menu: (ThreadItem) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var context = ThreadDraft()
    @State private var retryError: String?

    var body: some View {
        ScrollViewReader { proxy in
            ScuttleScroll(anchorsToBottom: true) {
                Group {
                    if snapshot {
                        VStack(alignment: .leading, spacing: 16) { transcript }
                    } else {
                        LazyVStack(alignment: .leading, spacing: 16) {
                            transcript
                            Color.clear.frame(height: 1).id("transcript-bottom")
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 16)
            }
            .onChange(of: state?.detail?.turns.count ?? 0) {
                guard !snapshot else { return }
                withAnimation(.spring(response: 0.28, dampingFraction: 0.88)) {
                    proxy.scrollTo("transcript-bottom", anchor: .bottom)
                }
            }
        }
        #if os(iOS)
        .scrollDismissesKeyboard(.interactively)
        #endif
        .safeAreaInset(edge: .top, spacing: 0) {
            CanvasBar(
                goBack: goBack,
                badgeCount: badgeCount,
                title: bot?.name ?? thread.map(prefs.title) ?? "Thread",
                bot: bot,
                newThread: newThread
            ) {
                if let thread { menu(thread) }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let thread {
                VStack(spacing: 6) {
                    if let pending = thread.pendingEnvironmentMove {
                        Text("Moving to \(pending.to?.name ?? "this machine") after this turn")
                            .font(.caption).foregroundStyle(palette.fgSubtle)
                    }
                    ComposerDock(
                        store: store, context: $context, manage: manageEnvironments,
                        moveEnvironment: { moveEnvironment(thread) },
                        thread: thread, botName: bot?.name,
                        isRunning: running, initialDraft: initialDraft, openSettings: openSettings)
                }
            }
        }
        .task(id: "\(store.activeEnvironmentId ?? ""):\(threadId)") {
            guard !snapshot else { return }
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("--preview-fixtures"), state?.detail != nil { return }
            #endif
            await store.openThread(threadId)
        }
    }

    private var state: ThreadDetailState? { store.threadDetails[threadId] }
    private var thread: ThreadItem? {
        store.activeWorkspace.threads.first { $0.id == threadId } ?? state?.detail?.thread
    }
    private var bot: AgentItem? { store.activeWorkspace.agents.first { $0.threadId == threadId } }
    private var live: ThreadLive? { store.liveActivity(for: threadId) }
    private var running: Bool {
        if thread?.status.isNeedsInput == true { return true }
        return thread?.status.isRunning == true || state?.streaming != nil
            || live?.isActive == true
            || state?.detail?.turns.last?.status == "running"
            || state?.detail?.turns.contains { $0.approvals.contains(where: \.isPending) } == true
    }

    @ViewBuilder private var transcript: some View {
        let host = store.activeEnvironment.map(prefs.name) ?? "This machine"
        if let detail = state?.detail {
            let handoffs = Dictionary(grouping: detail.environmentHandoffs ?? [], by: \.afterTurnId)
            ForEach(handoffs[nil] ?? []) { EnvironmentHandoffCard(handoff: $0, hostName: host) }
            ForEach(detail.turns) { turn in
                TurnView(
                    turn: turn, bot: bot,
                    livePhrase: turn.id == detail.turns.last?.id && live?.isActive == true
                        ? live?.activity.phrase : nil,
                    streaming: state?.streaming?.turnId == turn.id ? state?.streaming : nil,
                    onRespond: respond, retry: { retry(turn) })
                    .equatable()
                ForEach(handoffs[turn.id] ?? []) { EnvironmentHandoffCard(handoff: $0, hostName: host) }
            }
            if let streaming = state?.streaming, !detail.turns.contains(where: { $0.id == streaming.turnId }) {
                StreamingTurnView(streaming: streaming, bot: bot)
            }
            if let error = state?.error { Text(error).font(.caption).foregroundStyle(palette.danger) }
            if let retryError { Text(retryError).font(.caption).foregroundStyle(palette.danger) }
        } else if let error = state?.error {
            Text(error).foregroundStyle(palette.danger)
            Button("Try again") { Task { await store.openThread(threadId) } }.foregroundStyle(palette.accentText)
        } else {
            HStack {
                ActivitySpinner(size: 13)
                Text("Loading thread").font(.footnote).foregroundStyle(palette.fgSubtle)
            }.frame(maxWidth: .infinity)
        }
    }

    private func retry(_ turn: ThreadTurn) {
        let env = store.activeEnvironmentId
        retryError = nil
        Task {
            guard env == store.activeEnvironmentId else { return }
            do {
                try await store.sendTurn(
                    threadId: threadId, prompt: turn.userMessage, modelSelection: turn.modelSelection)
            } catch {
                guard env == store.activeEnvironmentId else { return }
                retryError = error.localizedDescription
                await store.openThread(threadId)
                guard env == store.activeEnvironmentId else { return }
                Haptics.warning(enabled: store.preferences.hapticsEnabled)
            }
        }
    }

    private func respond(_ approval: PendingApproval, optionId: String) {
        if approval.options.first(where: { $0.id == optionId })?.isDecline == true {
            Haptics.selection(enabled: store.preferences.hapticsEnabled)
        } else {
            Haptics.success(enabled: store.preferences.hapticsEnabled)
        }
        Task { await store.respondApproval(threadId: threadId, approvalId: approval.id, optionId: optionId) }
    }
}
