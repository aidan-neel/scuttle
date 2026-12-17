import ScuttleCore
import SwiftUI

enum ShellRoute: Hashable {
    case thread(String)
    case draft(UUID, focusOnOpen: Bool = false)

    var threadId: String? {
        if case .thread(let id) = self { return id }
        return nil
    }
}

enum ShellSheet: Identifiable {
    case environments, pair, direct, settings, usage, providers, createBot, threadMenu(ThreadItem), move(UnifiedThread)

    case issue(EntityLink)
    case botProfile(UnifiedBot), threadProfile(UnifiedThread)

    var id: String {
        switch self {
        case .issue(let target): target.urlString
        case .botProfile(let entry): "bot-\(entry.id)"
        case .threadProfile(let entry): "thread-\(entry.id)"
        case .environments: "environments"
        case .pair: "pair"
        case .direct: "direct"
        case .settings: "settings"
        case .usage: "usage"
        case .providers: "providers"
        case .createBot: "createBot"
        case .threadMenu(let item): "menu-\(item.id)"
        case .move(let item): "move-\(item.id)"
        }
    }
}

enum DrawerPhase {
    case closed, open, closing
}

struct DrawerShell: View {
    let store: ScuttleStore
    private let isPreviewOpen: Bool

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var preferences: WorkspacePreferences
    @State private var route: ShellRoute
    @State private var children: [String] = []
    @State private var drawerPhase: DrawerPhase
    @State private var carryOverDraft = ""
    @State private var sheet: ShellSheet?
    @State private var failedDrafts = FailedDrafts()
    @State private var navigatingEnvId: String?

    init(store: ScuttleStore, preview: ShellRoute? = nil, open: Bool = false) {
        self.store = store
        self.isPreviewOpen = open
        _preferences = State(initialValue: WorkspacePreferences(store, snapshot: preview != nil || open))
        _route = State(initialValue: preview ?? .draft(UUID()))
        _drawerPhase = State(initialValue: open ? .open : .closed)
    }

    private var attentionCount: Int {
        store.activeWorkspace.threads.count { thread in
            !thread.isWorker && !preferences.archived(thread) && (thread.status.isNeedsInput || thread.unreadAt != nil)
        }
    }

    private var currentThreadId: String? { children.last ?? route.threadId }
    private var workerMotion: Animation { reduced ? .easeOut(duration: 0.16) : Motion.settleDrawer }

    private var menuThreadID: String? {
        guard case .threadMenu(let thread) = sheet else { return nil }
        return thread.id
    }

    var body: some View {
        let landing = WorkspaceLanding(store)

        ZStack {
            if landing == .workspace {
                workspace
                    .ignoresSafeArea(.keyboard, edges: menuThreadID == nil ? [] : .bottom)
                    .animation(reduced ? nil : Motion.composer, value: menuThreadID)
            } else {
                ComputerSetup(store: store, landing: landing) { sheet = $0 }
            }
        }
        .animation(reduced ? nil : .easeInOut(duration: 0.23), value: landing == .workspace)
        .onChange(of: store.environments.isEmpty) {
            if store.environments.isEmpty { drawerPhase = .closed }
        }
        .overlay(alignment: .topTrailing) {
            if store.preferences.showPerfHud {
                PerfHudPill(perf: store.perf).padding(.top, 56).padding(.trailing, 12)
            }
        }
        .environment(preferences)
        .task(id: workerSource) {
            guard !snapshot, let environment = store.activeEnvironmentId else { return }
            try? await store.refreshWorkerLinks(in: environment)
        }
        .sheet(item: $sheet) { item in
            sheetContent(item)
                .environment(preferences)
                .scuttleSheet(palette: palette, size: sheetSize(item))
        }
        .alert("Couldn’t rename thread", isPresented: Binding(
            get: { preferences.renameError != nil },
            set: { if !$0 { preferences.renameError = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(preferences.renameError ?? "")
        }
        .environment(failedDrafts)
        .onAppear {
            handlePendingThreadRoute(store.pendingThreadRoute)
        }
        .onChange(of: store.pendingThreadRoute) { _, route in
            handlePendingThreadRoute(route)
        }
        .onChange(of: store.activeEnvironmentId) {
            carryOverDraft = ""
            preferences = WorkspacePreferences(store)
            let navigated = navigatingEnvId
            navigatingEnvId = nil
            guard navigated != store.activeEnvironmentId else { return }
            if let pending = store.pendingThreadRoute,
               pending.environmentId == store.activeEnvironmentId {
                return
            }
            if case .draft = route, store.activeEnvironment != nil { return }

            children = []
            route = .draft(UUID())
        }
    }

    private var workspace: some View {
        RevealDrawer(
            isOpen: drawerPhase == .open,
            setOpen: { setDrawerOpen($0, interactive: true) },
            didClose: {
                if drawerPhase == .closing { drawerPhase = .closed }
            },
            canOpen: children.isEmpty,
            onBack: back
        ) {
            drawerPanel
                .modifier(SnapshotSafeArea())
        } canvas: { width, backOffset in
            ZStack {
                page(route, level: 0, width: width, backOffset: backOffset)
                    .id(route)

                ForEach(Array(children.enumerated()), id: \.element) { index, id in
                    page(.thread(id), level: index + 1, width: width, backOffset: backOffset)
                        .transition(reduced ? .opacity : .offset(x: width))
                        .accessibilityAction(.escape, back)
                }
            }
        }
    }

    private func page(_ target: ShellRoute, level: Int, width: CGFloat, backOffset: CGFloat) -> some View {
        let depth = children.count - level
        let offset = depth == 0 ? backOffset : (backOffset - width) * 0.25

        return destinationView(target)
            .overlay {
                if depth > 0 {
                    Color.black.opacity(0.16 * (1 - Double(backOffset / max(1, width)))).ignoresSafeArea()
                }
            }
            .offset(x: reduced ? 0 : offset)
            .zIndex(Double(level))
            .allowsHitTesting(depth == 0)
            .accessibilityHidden(depth > 0)
    }

    private var drawerPanel: some View {
        DrawerView(
            store: store,
            selected: currentThreadId,
            phase: drawerPhase,
            navigate: openRoute,
            compose: startDraft,
            present: { sheet = $0 },
            onThreadRemoved: { env, threadId in
                guard currentThreadId == threadId, store.activeEnvironmentId == env else { return }
                leaveCurrentThread()
            }
        )
    }

    @ViewBuilder private func destinationView(_ target: ShellRoute) -> some View {
        switch target {
        case .thread(let id):
            ThreadScreen(
                store: store,
                threadId: id,
                initialDraft: target == route ? carryOverDraft : "",
                showingMenu: menuThreadID == id,
                badgeCount: target == route ? attentionCount : 0,
                leading: .back,
                onLeading: back,
                newThread: startDraft,
                openSettings: { sheet = .settings },
                menu: { sheet = .threadMenu($0) }
            )
            .environment(\.openURL, entityAction(in: store.activeEnvironmentId))
            .modifier(SnapshotSafeArea())
            .background(palette.canvas.ignoresSafeArea())
        case .draft(_, let focusOnOpen):
            DraftThreadCanvas(
                store: store,
                badgeCount: attentionCount,
                focusOnOpen: focusOnOpen,
                openDrawer: { setDrawerOpen(true) },
                manage: { sheet = .environments },
                openSettings: { sheet = .settings }
            ) { envId, id, edits in
                guard route == target else { return }
                if envId != store.activeEnvironmentId {
                    navigatingEnvId = envId
                    store.switchActiveEnvironment(envId)
                }
                carryOverDraft = edits
                route = .thread(id)
            }
            .modifier(SnapshotSafeArea())
            .background(palette.canvas.ignoresSafeArea())
        }
    }

    private var workerSource: String {
        "\(store.activeEnvironmentId ?? "")/\(store.activeConnection?.transport.wsConnected == true)"
    }

    private func entityAction(in environment: String?) -> OpenURLAction {
        OpenURLAction { url in
            guard url.scheme == "scuttle-thread" || url.scheme == "scuttle-issue" else { return .systemAction }
            guard let target = EntityLink(url.absoluteString) else { return .discarded }
            let destination = target.environmentId ?? environment

            if target.kind == .issue {
                sheet = .issue(EntityLink(kind: .issue, id: target.id, environmentId: destination))
                return .handled
            }

            sheet = nil
            if let destination, destination != store.activeEnvironmentId {
                guard store.environments.contains(where: { $0.id == destination }) else { return .discarded }
                openRoute(destination, .thread(target.id))
            } else if target.id != currentThreadId {
                openChild(target.id)
            }

            return .handled
        }
    }

    @ViewBuilder private func sheetContent(_ item: ShellSheet) -> some View {
        switch item {
        case .issue(let target):
            IssueDetailSheet(store: store, target: target)
                .environment(\.openURL, entityAction(in: target.environmentId))
        case .environments:
            EnvironmentsSheet(store: store)
        case .pair:
            PairMachineSheet(store: store)
        case .direct:
            AddDirectURLSheet(store: store)
        case .settings:
            SettingsSheet(store: store)
        case .usage:
            NavigationStack {
                UsageSettingsView(store: store)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button { sheet = nil } label: {
                                ScuttleIcon(.x, size: 19)
                            }
                            .accessibilityLabel("Close")
                        }
                    }
            }
        case .providers:
            NavigationStack {
                ProvidersSettingsView(store: store)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button { sheet = nil } label: {
                                ScuttleIcon(.x, size: 19)
                            }
                            .accessibilityLabel("Close")
                        }
                    }
            }
        case .botProfile(let entry):
            BotProfileSheet(store: store, entry: entry)
        case .threadProfile(let entry):
            SheetScaffold(title: preferences.title(entry.thread)) {
                ConversationDetails(store: store, thread: entry.thread, machine: entry.machineName, envId: entry.envId)
            }
        case .createBot:
            CreateBotSheet(store: store) { envId, threadId in
                sheet = nil
                openRoute(envId, .thread(threadId))
            }
        case .threadMenu(let thread):
            let current = store.activeWorkspace.threads.first { $0.id == thread.id } ?? thread
            ThreadActionsSheet(store: store, thread: current) {
                sheet = nil
                if preferences.archived(thread), currentThreadId == thread.id {
                    leaveCurrentThread()
                }
            }
        case .move(let entry):
            MoveEnvironmentSheet(store: store, thread: entry.thread, hostEnvironmentId: entry.envId)
        }
    }

    private func sheetSize(_ item: ShellSheet) -> SheetSize {
        switch item {
        case .settings, .usage, .providers: .full
        case .pair, .direct, .move: .fitted
        default: .expandable
        }
    }

    private func handlePendingThreadRoute(_ route: PendingThreadRoute?) {
        guard let route else { return }
        store.consumePendingThreadRoute(route)
        sheet = nil
        if let envId = route.environmentId, envId == store.activeEnvironmentId {
            navigatingEnvId = envId
        }
        openRoute(route.environmentId, .thread(route.threadId))
    }

    private func openRoute(_ envId: String?, _ target: ShellRoute) {
        carryOverDraft = ""
        if let envId, envId != store.activeEnvironmentId,
           store.environments.contains(where: { $0.id == envId }) {
            navigatingEnvId = envId
            store.switchActiveEnvironment(envId)
        }
        if !children.isEmpty { children = [] }
        route = target
        setDrawerOpen(false)
    }

    private func openChild(_ threadId: String) {
        Keyboard.dismiss()

        withAnimation(workerMotion) {
            if route.threadId == threadId {
                children = []
            } else if let index = children.firstIndex(of: threadId) {
                children.removeSubrange((index + 1)...)
            } else {
                children.append(threadId)
            }
        }
    }

    private func startDraft() {
        carryOverDraft = ""
        let fade: Animation? = drawerPhase == .closed && !reduced ? .easeOut(duration: 0.2) : nil

        withAnimation(fade) {
            children = []
            route = .draft(UUID(), focusOnOpen: true)
        }

        setDrawerOpen(false)
    }

    private func back() {
        guard !children.isEmpty else {
            setDrawerOpen(true)
            return
        }
        Keyboard.dismiss()

        withAnimation(workerMotion) {
            _ = children.removeLast()
        }
    }

    private func leaveCurrentThread() {
        if children.isEmpty {
            startDraft()
        } else {
            back()
        }
    }

    private func setDrawerOpen(_ open: Bool, interactive: Bool = false) {
        guard !isPreviewOpen, open != (drawerPhase == .open) else { return }

        let animation = open && !interactive ? Motion.openDrawer : Motion.settleDrawer
        withAnimation(reduced ? nil : animation) {
            drawerPhase = open ? .open : .closing
        }
    }
}

/// `ImageRenderer` has no safe area, so snapshots pad for the status bar and home indicator.
private struct SnapshotSafeArea: ViewModifier {
    @Environment(\.isSnapshotRendering) private var isSnapshot

    func body(content: Content) -> some View {
        content.padding(isSnapshot ? ScuttleSnapshotView.insets : EdgeInsets())
    }
}
