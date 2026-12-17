import ScuttleCore
import SwiftUI

struct ThreadScreen: View {
    let store: ScuttleStore
    let threadId: String
    let initialDraft: String
    let showingMenu: Bool
    var badgeCount: Int = 0
    let leading: HeaderLeading
    let onLeading: () -> Void
    let newThread: () -> Void
    let openSettings: () -> Void
    let menu: (ThreadItem) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var position = ScrollPosition(idType: String.self)
    @State private var following = true
    @State private var firstTurnId: String?
    @State private var outgoing: OutgoingMessage?
    @State private var retryError: String?

    private enum TranscriptAnchor { case bottom }

    private let pageSize = 16
    private var turnSpacing: CGFloat { bot == nil ? 24 : 16 }

    var body: some View {
        Group {
            if activeThread == nil, let cloudThread {
                CloudOfflineThreadView(
                    store: store,
                    threadId: threadId,
                    cloudThread: cloudThread,
                    cloudAgent: cloudAgent,
                    leading: leading,
                    badgeCount: badgeCount,
                    onLeading: onLeading
                )
            } else {
                VStack(spacing: 0) {
                    viewport
                        .environment(\.transcriptStore, store)
                        .environment(\.transcriptEnvironment, store.activeEnvironmentId)
                        .environment(\.entityKeys, entityKeys)
                    dock
                }
                .task(id: "\(store.activeEnvironmentId ?? ""):\(threadId)") {
                    guard !snapshot else { return }
                    #if DEBUG
                    if ProcessInfo.processInfo.arguments.contains("--preview-fixtures"), state?.detail != nil { return }
                    #endif
                    await store.openThread(threadId)
                }
            }
        }
    }

    private var entityKeys: [String: EntityLink] {
        let workspace = store.activeWorkspace
        return EntityLink.keys(
            projectId: thread?.projectId, agents: workspace.agents, threads: workspace.threads,
            issues: workspace.issues ?? [], workers: store.activeConnection?.workers ?? [])
    }

    private var viewport: some View {
        ScrollViewReader { scroll in
            GeometryReader { proxy in
                conversation
                    .modifier(TranscriptHeight(height: proxy.size.height, limit: proxy.size.height))
            }
            .onChange(of: showingMenu) {
                guard !showingMenu, following else { return }
                scroll.scrollTo(TranscriptAnchor.bottom, anchor: .bottom)
            }
        }
    }

    private var conversation: some View {
        ScuttleScroll(anchorsToBottom: true) {
            VStack(alignment: .leading, spacing: turnSpacing) { transcript }
                .scrollTargetLayout()
                .padding(.horizontal, 16)
                .padding(.top, 12)
            Color.clear.frame(height: 20).id(TranscriptAnchor.bottom)
        }
        .scrollPosition($position, anchor: .bottom)
        .onScrollPhaseChange { _, phase, context in scrollChanged(phase, geometry: context.geometry) }
        .onScrollGeometryChange(for: Bool.self, of: { $0.contentOffset.y + $0.contentInsets.top <= 1 }) { _, atTop in
            if atTop && !following { showOlderTurns() }
        }
        .onChange(of: state?.detail?.turns.last?.id, initial: true) {
            guard following else { return }
            withAnimation(reduced || outgoing == nil ? nil : Motion.composer) {
                position.scrollTo(edge: .bottom)
            }
        }
        .onChange(of: following) {
            guard following else { return }
            withAnimation(reduced ? nil : .smooth(duration: 0.32)) {
                position.scrollTo(edge: .bottom)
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
    }

    @ViewBuilder private var dock: some View {
        if let thread {
            VStack(spacing: 0) {
                if let pending = thread.pendingEnvironmentMove {
                    Text("Moving to \(pending.to?.name ?? "this machine") after this turn")
                        .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                }
                VStack(spacing: 8) {
                    EnvironmentQueue(store: store, threadId: threadId, items: state?.detail?.queuedTurns ?? [])
                }
                .padding(.horizontal, 12)
                .modifier(TranscriptResize(enabled: !snapshot && !reduced))
                .clipped()

                ComposerDock(
                    store: store, thread: thread, botName: bot?.name,
                    isRunning: running, initialDraft: initialDraft, openSettings: openSettings,
                    onOptimisticSend: beginSend)
            }
        }
    }

    private var state: ThreadDetailState? { store.threadDetails[threadId] }
    private var activeThread: ThreadItem? { store.activeWorkspace.threads.first { $0.id == threadId } }
    private var cloudThread: CloudThread? { store.cloudThreads.first { $0.id == threadId } }
    private var cloudAgent: CloudAgent? {
        if let agentId = cloudThread?.agentId,
           let match = store.cloudAgents.first(where: { $0.id == agentId }) {
            return match
        }
        return store.cloudAgents.first { $0.primaryThreadId == threadId }
    }
    private var thread: ThreadItem? {
        activeThread ?? state?.detail?.thread
    }
    private var bot: AgentItem? { store.activeWorkspace.agents.first { $0.threadId == threadId } }
    private var live: ThreadLive? { store.liveActivity(for: threadId) }
    private var running: Bool {
        if let detail = state?.detail, let last = detail.turns.last {
            if last.status == "running" || !detail.pendingApprovals.isEmpty { return true }
            return state?.streaming != nil
        }
        if thread?.status.isNeedsInput == true { return true }
        return thread?.status.isRunning == true || state?.streaming != nil || live?.isActive == true
    }

    @ViewBuilder private var transcript: some View {
        if let detail = state?.detail {
            let handoffs = Dictionary(grouping: detail.environmentHandoffs ?? [], by: \.afterTurnId)
            let recent = visibleTurns(detail.turns)
            if recent.startIndex == 0 {
                ForEach(handoffs[nil] ?? []) { EnvironmentHandoffCard(handoff: $0, store: store) }
            }
            rows(recent, in: detail, handoffs: handoffs)
            if let streaming = state?.streaming, !detail.turns.contains(where: { $0.id == streaming.turnId }) {
                StreamingTurnView(streaming: streaming, isBotThread: bot != nil)
            }
            if state?.error != nil { ConnectionRecovery(store: store, threadID: threadId) }
            if let retryError { Text(retryError).font(.geist(.footnote)).foregroundStyle(palette.danger) }
        } else if state?.error != nil {
            ConnectionRecovery(store: store, threadID: threadId)
        } else {
            HStack(spacing: 8) {
                ActivitySpinner(size: 13, color: palette.fgSubtle)
                Text("Loading thread").font(.geist(size: 15)).foregroundStyle(palette.fgSubtle)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 40)
        }
    }

    private func scrollChanged(_ phase: ScrollPhase, geometry: ScrollGeometry) {
        switch phase {
        case .interacting, .decelerating:
            following = false
            if firstTurnId == nil {
                firstTurnId = state?.detail?.turns.suffix(pageSize).first?.id
            }
        case .idle:
            following = geometry.distanceToBottom < 32
            if following { firstTurnId = nil }
        default:
            break
        }
    }

    private func visibleTurns(_ turns: [ThreadTurn]) -> ArraySlice<ThreadTurn> {
        if snapshot { return turns[...] }
        if let firstTurnId, let index = turns.firstIndex(where: { $0.id == firstTurnId }) {
            return turns[index...]
        }
        return turns.suffix(pageSize)
    }

    private func showOlderTurns() {
        guard let turns = state?.detail?.turns else { return }
        let current = visibleTurns(turns)
        guard current.startIndex > 0, let first = current.first else { return }

        firstTurnId = turns[max(0, current.startIndex - pageSize)].id
        position.scrollTo(id: first.id, anchor: .top)
    }

    private func rows(
        _ turns: ArraySlice<ThreadTurn>, in detail: ThreadDetail,
        handoffs: [String?: [EnvironmentHandoff]]
    ) -> some View {
        let isBot = bot != nil
        let spacing = turnSpacing
        let streaming = state?.streaming

        let entries = turns.indices.map { index in
            let turn = turns[index]
            let message = outgoing?.index == index && outgoing?.prompt == turn.userMessage ? outgoing : nil

            return (id: message?.id ?? turn.id, index: index, message: message)
        }

        return ForEach(entries, id: \.id) { entry in
            let index = entry.index
            let turn = turns[index]
            let previous = index > 0 ? detail.turns[index - 1].startedAt : nil

            VStack(alignment: .leading, spacing: spacing) {
                if let time = ChatTime.separator(previous: previous, current: turn.startedAt) {
                    TurnTime(date: time)
                }

                TurnView(
                    store: store, turn: turn, uploads: entry.message?.uploads ?? [],
                    isBotThread: isBot, sent: entry.message?.sent,
                    workerTitle: turn.id == detail.turns.first?.id ? detail.thread.worker?.title : nil,
                    streaming: streaming?.turnId == turn.id ? streaming : nil,
                    isLatestTurn: detail.turns.last?.id == turn.id,
                    onRespond: respond, retry: { retry(turn) })
                    .equatable()
                    .modifier(TranscriptResize(enabled: !snapshot && !reduced && turn.id == detail.turns.last?.id))

                ForEach(handoffs[turn.id] ?? []) { EnvironmentHandoffCard(handoff: $0, store: store) }
            }
            .modifier(SendEntrance(sent: snapshot || reduced ? nil : entry.message?.sent))
        }
    }

    private func beginSend(_ prompt: String?, uploads: [AttachmentUpload]) {
        outgoing = prompt.map {
            OutgoingMessage(prompt: $0, index: state?.detail?.turns.count ?? 0, uploads: uploads)
        }

        if prompt != nil { following = true }
    }

    private func retry(_ turn: ThreadTurn) {
        let env = store.activeEnvironmentId
        retryError = nil
        Task {
            guard env == store.activeEnvironmentId else { return }
            beginSend(turn.userMessage, uploads: [])
            let retryID = outgoing?.id

            do {
                try await store.sendTurn(
                    threadId: threadId, prompt: turn.userMessage, modelSelection: turn.modelSelection,
                    existingAttachments: turn.attachments)
            } catch {
                guard env == store.activeEnvironmentId else { return }
                if outgoing?.id == retryID { outgoing = nil }
                retryError = error.localizedDescription
                await store.openThread(threadId)
                guard env == store.activeEnvironmentId else { return }
                Haptics.warning(enabled: store.preferences.hapticsEnabled)
            }
        }
    }

    private func respond(_ approval: PendingApproval, response: RespondApprovalPayload) {
        if response.dismissed == true || approval.options.first(where: { $0.id == response.optionId })?.isDecline == true {
            Haptics.selection(enabled: store.preferences.hapticsEnabled)
        } else {
            Haptics.success(enabled: store.preferences.hapticsEnabled)
        }
        Task { await store.respondApproval(threadId: threadId, approvalId: approval.id, response: response) }
    }
}

private struct TranscriptResize: ViewModifier {
    let enabled: Bool
    @State private var height: CGFloat?

    func body(content: Content) -> some View {
        if enabled {
            content
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { next in
                    withAnimation(height == nil ? nil : .smooth(duration: 0.32)) { height = next }
                }
                .modifier(TranscriptHeight(height: height))
        } else {
            content
        }
    }
}

private struct TranscriptHeight: ViewModifier, Animatable {
    var height: CGFloat?
    var limit: CGFloat = .infinity

    nonisolated var animatableData: CGFloat {
        get { height ?? 0 }
        set { height = newValue }
    }

    func body(content: Content) -> some View {
        content.frame(height: height.map { min($0, limit) }, alignment: .top)
    }
}

extension ScrollGeometry {
    var distanceToBottom: CGFloat {
        contentSize.height - visibleRect.maxY
    }
}
