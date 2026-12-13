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
    @State private var isSwitcherPresented = false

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
        if let detail = state?.detail {
            VStack(alignment: .leading, spacing: isBotThread ? 22 : 28) {
                ForEach(detail.turns) { turn in
                    TurnView(
                        turn: turn,
                        isBotThread: isBotThread,
                        livePhrase: turn.id == detail.turns.last?.id ? activePhrase : nil,
                        streaming: state?.streaming,
                        onRespond: respond
                    )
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
                activeEnvironmentId: store.activeEnvironmentId,
                modelChoices: modelChoices,
                onSelectEnvironment: switchEnvironment,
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

    private var composerMeta: ComposerMeta {
        ComposerMeta(
            environmentName: store.activeEnvironment?.name ?? (thread?.runtime ?? "local").capitalized,
            isOnline: store.activeEnvironment?.isOnline ?? false,
            branch: thread?.branch ?? "main",
            mode: (thread?.runtimeMode ?? "auto").capitalized,
            modelLabel: modelOverride?.label ?? currentModelLabel
        )
    }

    private func switchEnvironment(_ environmentId: String) {
        guard environmentId != store.activeEnvironmentId else { return }
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        Task {
            await store.selectEnvironment(environmentId)
            dismiss()
        }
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
