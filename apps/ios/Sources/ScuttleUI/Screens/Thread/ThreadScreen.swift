import ScuttleCore
import SwiftUI

struct ThreadScreen: View {
    let store: ScuttleStore
    let threadId: String

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""
    @State private var modelOverride: ModelChoice?
    @State private var sendError: String?
    @State private var moveNotice: String?
    @State private var isSwitcherPresented = false
    @State private var pendingMoveTargetId: String?
    @State private var isMoveSheetPresented = false

    var body: some View {
        ScuttleScroll(anchorsToBottom: true) {
            transcript
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 18)
        }
        .background(palette.canvas.ignoresSafeArea())
        .safeAreaInset(edge: .top, spacing: 0) { header }
        .safeAreaInset(edge: .bottom, spacing: 0) { composer }
        .hiddenNavigationBar()
        .task(id: threadId) { await store.openThread(threadId) }
        .sheet(isPresented: $isSwitcherPresented) {
            EnvironmentSwitcherSheet(store: store)
                .scuttleSheet(palette: palette)
        }
        .sheet(isPresented: $isMoveSheetPresented) {
            if let thread {
                MoveEnvironmentSheet(
                    store: store,
                    thread: thread,
                    agent: bot,
                    initialTargetId: pendingMoveTargetId
                )
                .scuttleSheet(palette: palette, detents: [.medium, .large])
            }
        }
    }

    private var state: ThreadDetailState? {
        store.threadDetails[threadId]
    }

    private var thread: ThreadItem? {
        state?.detail?.thread ?? store.activeWorkspace.threads.first { $0.id == threadId }
    }

    private var bot: AgentItem? {
        store.activeWorkspace.agents.first { $0.threadId == threadId }
    }

    private var avatar: BotAvatar {
        bot?.avatar ?? BotAvatar(shape: "orb", color: "gray")
    }

    private var displayName: String {
        bot?.name ?? thread?.title ?? "Thread"
    }

    private var live: ThreadLive? {
        store.liveActivity(for: threadId)
    }

    private var isRunning: Bool {
        thread?.status.isRunning == true || state?.streaming != nil || live?.isActive == true
    }

    private var header: some View {
        ChromeTopBar {
            HStack(spacing: 10) {
                GlassIconButton(systemImage: "chevron.left", accessibilityLabel: "Back") { dismiss() }
                if bot != nil {
                    BotIdenticonView(avatar: avatar, size: 24, mood: isRunning ? .working : .idle)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(displayName)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.fg)
                        .lineLimit(1)
                    Button {
                        Haptics.selection(enabled: store.preferences.hapticsEnabled)
                        isSwitcherPresented = true
                    } label: {
                        HStack(spacing: 4) {
                            Text(subtitle)
                                .lineLimit(1)
                            Image(systemName: "chevron.down")
                                .font(.system(size: 8, weight: .bold))
                        }
                        .font(.system(size: 12))
                        .foregroundStyle(palette.fgFaint)
                    }
                    .buttonStyle(PressableStyle(pressedScale: 0.96))
                }
            }
        } trailing: {
            if isRunning {
                GlassIconButton(systemImage: "stop.fill", accessibilityLabel: "Stop turn", size: 34) { stop() }
            } else {
                GlassIconButton(systemImage: "arrow.clockwise", accessibilityLabel: "Reload thread", size: 34) {
                    Task { await store.openThread(threadId) }
                }
            }
        }
    }

    private var subtitle: String {
        let machine = store.activeEnvironment?.name ?? "Offline"
        guard let branch = thread?.branch else { return machine }
        return "\(machine) · \(branch)"
    }

    @ViewBuilder
    private var transcript: some View {
        let isBotThread = bot != nil
        let hostName = store.activeEnvironment?.name ?? "This machine"
        if let detail = state?.detail {
            let handoffs = detail.environmentHandoffs ?? []
            let leadingHandoffs = handoffs.filter { $0.afterTurnId == nil }
            VStack(alignment: .leading, spacing: isBotThread ? 22 : 28) {
                ForEach(leadingHandoffs) { handoff in
                    EnvironmentHandoffCard(handoff: handoff, hostName: hostName)
                }
                ForEach(detail.turns) { turn in
                    TurnView(
                        turn: turn,
                        isBotThread: isBotThread,
                        livePhrase: turn.id == detail.turns.last?.id ? activePhrase : nil,
                        streaming: state?.streaming,
                        onRespond: respond
                    )
                    ForEach(handoffs.filter { $0.afterTurnId == turn.id }) { handoff in
                        EnvironmentHandoffCard(handoff: handoff, hostName: hostName)
                    }
                }
                if let streaming = state?.streaming, !detail.turns.contains(where: { $0.id == streaming.turnId }) {
                    StreamingTurnView(streaming: streaming, isBotThread: isBotThread)
                }
            }
        } else if let error = state?.error {
            InboxEmptyState(title: "Couldn’t load this thread", message: error, actionTitle: "Try again") {
                Task { await store.openThread(threadId) }
            }
        } else {
            HStack(spacing: 8) {
                ActivitySpinner(size: 13)
                Text("Loading thread")
                    .font(.system(size: 13))
                    .foregroundStyle(palette.fgFaint)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 120)
        }
    }

    private var activePhrase: String? {
        guard let live, live.isActive else { return nil }
        return live.activity.phrase
    }

    private var composer: some View {
        VStack(spacing: 6) {
            if let note = pendingMoveBanner {
                Label(note, systemImage: "arrow.left.arrow.right")
                    .font(.system(size: 12))
                    .foregroundStyle(palette.fgMuted)
                    .padding(.horizontal, 20)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let sendError {
                Label(sendError, systemImage: "exclamationmark.circle")
                    .font(.system(size: 12.5))
                    .foregroundStyle(palette.warning)
                    .padding(.horizontal, 20)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ComposerDock(
                text: $draft,
                placeholder: "Message \(displayName), / for commands, @ for context",
                isRunning: isRunning,
                meta: composerMeta,
                environments: store.environments,
                activeEnvironmentId: activeExecutionEnvironmentId,
                modelChoices: modelChoices,
                onSelectEnvironment: handleEnvironmentChoice,
                onManageEnvironments: { isSwitcherPresented = true },
                onSelectModel: { modelOverride = $0 },
                onSend: send,
                onStop: stop
            )
        }
        .background {
            LinearGradient(colors: [palette.canvas.opacity(0), palette.canvas], startPoint: .top, endPoint: .center)
                .ignoresSafeArea(edges: .bottom)
                .allowsHitTesting(false)
        }
    }

    private var activeExecutionEnvironmentId: String? {
        thread?.pendingEnvironmentMove?.to?.id ?? thread?.environment?.id ?? store.activeEnvironmentId
    }

    private var pendingMoveBanner: String? {
        if let pending = thread?.pendingEnvironmentMove {
            let target = pending.to?.name ?? store.activeEnvironment?.name ?? "this machine"
            return isRunning ? "Moves to \(target) after this turn" : "Moving to \(target)…"
        }
        return moveNotice
    }

    private var composerMeta: ComposerMeta {
        let name = thread?.pendingEnvironmentMove?.to?.name
            ?? thread?.environment?.name
            ?? store.activeEnvironment?.name
            ?? (thread?.runtime ?? "local").capitalized
        return ComposerMeta(
            environmentName: name,
            isOnline: store.activeEnvironment?.isOnline ?? false,
            branch: thread?.branch ?? "main",
            mode: (thread?.runtimeMode ?? "auto").capitalized,
            modelLabel: modelOverride?.label ?? currentModelLabel
        )
    }

    private func handleEnvironmentChoice(_ environmentId: String) {
        guard let thread else { return }
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        let targetId: String? = environmentId == store.activeEnvironmentId ? nil : environmentId

        if isRunning || thread.pendingEnvironmentMove != nil {
            Task {
                do {
                    let result = try await store.queueConversationMove(threadId: thread.id, targetEnvironmentId: targetId)
                    moveNotice = result.kind == "queued" ? "Move queued for after this turn." : nil
                    sendError = nil
                } catch {
                    sendError = error.localizedDescription
                }
            }
            return
        }

        if targetId == thread.environment?.id { return }
        pendingMoveTargetId = targetId ?? "__host__"
        isMoveSheetPresented = true
    }

    private var currentModelLabel: String {
        guard let selection = thread?.modelSelection else { return "Model" }
        let match = modelChoices.first { $0.selection.providerId == selection.providerId && $0.selection.model == selection.model }
        return match?.label ?? selection.displayName
    }

    private var modelChoices: [ModelChoice] {
        store.activeWorkspace.modelChoices
    }

    private func send() {
        let prompt = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty else { return }

        draft = ""
        sendError = nil
        Haptics.tap(enabled: store.preferences.hapticsEnabled)

        Task {
            do {
                try await store.sendTurn(threadId: threadId, prompt: prompt, modelSelection: modelOverride?.selection)
            } catch {
                sendError = error.localizedDescription
                draft = prompt
                Haptics.warning(enabled: store.preferences.hapticsEnabled)
            }
        }
    }

    private func stop() {
        Haptics.tap(enabled: store.preferences.hapticsEnabled)
        Task { await store.interruptTurn(threadId: threadId) }
    }

    private func respond(_ approval: PendingApproval, optionId: String) {
        Haptics.success(enabled: store.preferences.hapticsEnabled)
        Task { await store.respondApproval(threadId: threadId, approvalId: approval.id, optionId: optionId) }
    }
}
