import ScuttleCore
import SwiftUI

struct ThreadScreen: View {
    let store: ScuttleStore
    let threadId: String
    let initialDraft: String
    var badgeCount: Int = 0
    let leading: HeaderLeading
    let onLeading: () -> Void
    let newThread: () -> Void
    let openSettings: () -> Void
    let menu: (ThreadItem) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var retryError: String?

    var body: some View {
        ScrollViewReader { proxy in
            ScuttleScroll(anchorsToBottom: true) {
                Group {
                    if snapshot {
                        VStack(alignment: .leading, spacing: 24) { transcript }
                    } else {
                        VStack(spacing: 0) {
                            LazyVStack(alignment: .leading, spacing: 24) { transcript }
                            Color.clear.frame(height: 1).id("transcript-bottom")
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 20)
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
            CanvasHeader(leading: leading, badgeCount: badgeCount, onLeading: onLeading) {
                HeaderTitle(title: bot?.name ?? thread.map(prefs.title) ?? "Thread", bot: bot) {
                    if let thread { menu(thread) }
                }
                HeaderActions {
                    HeaderIconButton(icon: .editOne, label: "New thread", action: newThread)
                    HeaderIconButton(icon: .dots, label: "Thread actions") {
                        if let thread { menu(thread) }
                    }
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let thread {
                VStack(spacing: 0) {
                    if let pending = thread.pendingEnvironmentMove {
                        Text("Moving to \(pending.to?.name ?? "this machine") after this turn")
                            .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                    }
                    ComposerDock(
                        store: store, thread: thread, botName: bot?.name,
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
            let latest = detail.turns.last { $0.origin != "bounce" && ($0.status == "running" || !$0.assistantMessage.isEmpty) }?.id
            ForEach(detail.turns) { turn in
                TurnView(
                    turn: turn, bot: bot,
                    workerTitle: turn.id == detail.turns.first?.id ? detail.thread.worker?.title : nil,
                    streaming: state?.streaming?.turnId == turn.id ? state?.streaming : nil,
                    latestReply: turn.id == latest, onRespond: respond, retry: { retry(turn) })
                    .equatable()
                ForEach(handoffs[turn.id] ?? []) { EnvironmentHandoffCard(handoff: $0, hostName: host) }
            }
            if let streaming = state?.streaming, !detail.turns.contains(where: { $0.id == streaming.turnId }) {
                StreamingTurnView(streaming: streaming, bot: bot)
            }
            if let error = state?.error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
            if let retryError { Text(retryError).font(.geist(.footnote)).foregroundStyle(palette.danger) }
        } else if let error = state?.error {
            VStack(spacing: 12) {
                Text(error)
                    .font(.geist(size: 15))
                    .foregroundStyle(palette.danger)
                    .multilineTextAlignment(.center)
                Button { Task { await store.openThread(threadId) } } label: {
                    Text("Try again")
                        .font(.geist(size: 15, weight: .semibold))
                        .foregroundStyle(palette.fg)
                        .padding(.horizontal, 18)
                        .frame(height: 40)
                        .scuttleGlassControl(in: Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(PressableStyle(pressedScale: 0.96))
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 40)
        } else {
            HStack(spacing: 8) {
                ActivitySpinner(size: 13, color: palette.fgSubtle)
                Text("Loading thread").font(.geist(size: 15)).foregroundStyle(palette.fgSubtle)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 40)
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
