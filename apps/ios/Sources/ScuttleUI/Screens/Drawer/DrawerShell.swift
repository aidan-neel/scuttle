import ScuttleCore
import SwiftUI

enum ShellRoute: Hashable {
    case thread(String)
    case draft(UUID)

    var threadId: String? {
        if case .thread(let id) = self { return id }
        return nil
    }
}

enum ShellSheet: Identifiable {
    case environments, settings, usage, providers, createBot, threadMenu(ThreadItem), move(ThreadItem)

    var id: String {
        switch self {
        case .environments: "environments"
        case .settings: "settings"
        case .usage: "usage"
        case .providers: "providers"
        case .createBot: "createBot"
        case .threadMenu(let item): "menu-\(item.id)"
        case .move(let item): "move-\(item.id)"
        }
    }
}

@MainActor @Observable
final class WorkspacePreferences {
    var renameError: String?
    private weak var store: ScuttleStore?
    private let defaults: UserDefaults?
    private let key: String
    private let namesKey: String
    private var names: [String: String]
    private var values: [String: String] {
        didSet { defaults?.set(values, forKey: key) }
    }

    init(_ store: ScuttleStore, snapshot: Bool = false) {
        self.store = store
        let account: String
        if case .signedIn(let user, _, _) = store.auth { account = user.id } else { account = "direct" }
        key = "workspace.\(account).\(store.activeEnvironmentId ?? "")"
        namesKey = "machineNames.\(account)"
        defaults = snapshot ? nil : .standard
        names = defaults?.dictionary(forKey: namesKey) as? [String: String] ?? [:]
        values = defaults?.dictionary(forKey: key) as? [String: String] ?? [:]
    }

    subscript(_ name: String) -> String {
        get { values[name] ?? "" }
        set { values[name] = newValue.isEmpty ? nil : newValue }
    }

    var hasLocalTitles: Bool { values.keys.contains { $0.hasPrefix("title.") } }

    var hasLocalUnarchivedOverrides: Bool {
        values.contains { $0.key.hasPrefix("archive.") && $0.value == "false" }
    }

    func title(_ item: ThreadItem) -> String { values["title.\(item.id)"] ?? item.title }
    func name(_ env: LinkedEnvironment) -> String { names[env.id] ?? env.name }

    func rename(_ env: LinkedEnvironment, to name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        names[env.id] = trimmed.isEmpty ? nil : trimmed
        defaults?.set(names, forKey: namesKey)
    }

    func pinned(_ item: ThreadItem) -> Bool { flag("pin.\(item.id)", fallback: item.pinnedAt != nil) }
    func archived(_ item: ThreadItem) -> Bool { flag("archive.\(item.id)", fallback: item.archivedAt != nil) }

    private func flag(_ key: String, fallback: Bool) -> Bool {
        guard let value = values[key] else { return fallback }
        return value == "true"
    }

    func preferred(_ key: String) -> String {
        self[key].isEmpty ? self["recent" + key.capitalized] : self[key]
    }

    func project(in workspace: WorkspaceSnapshot) -> Project? {
        let id = preferred("project")
        let projects = workspace.localThreadProjects
        return projects.first { $0.id == id } ?? projects.first
    }

    func isFavoriteModel(_ id: String) -> Bool {
        let canonical = Self.canonicalFavoriteKey(id)
        if let synced = store?.preferences.favoriteModels,
           synced.contains(canonical) || synced.contains(id) {
            return true
        }
        return values["favModel.\(id)"] == "true" || values["favModel.\(canonical)"] == "true"
    }

    func toggleFavoriteModel(_ id: String) {
        let canonical = Self.canonicalFavoriteKey(id)
        values["favModel.\(id)"] = nil
        values["favModel.\(canonical)"] = nil
        store?.toggleFavoriteModel(canonical)
    }

    private static func canonicalFavoriteKey(_ raw: String) -> String {
        if raw.contains("::") { return raw }
        if let slash = raw.firstIndex(of: "/") {
            return "\(raw[..<slash])::\(raw[raw.index(after: slash)...])"
        }
        return raw
    }

    func isHiddenModel(_ id: String) -> Bool { values["hideModel.\(id)"] == "true" }
    func toggleHiddenModel(_ id: String) {
        values["hideModel.\(id)"] = isHiddenModel(id) ? nil : "true"
    }
}

@MainActor @Observable
final class FailedDrafts {
    private struct Key: Hashable {
        let environment: String
        let thread: String?
    }

    private var drafts: [Key: String] = [:]
    private(set) var version = 0

    func save(_ text: String, environment: String, thread: String?) {
        let key = Key(environment: environment, thread: thread)
        drafts[key] = drafts[key].map { $0 + "\n" + text } ?? text
        version &+= 1
    }

    func take(environment: String, thread: String?) -> String? {
        drafts.removeValue(forKey: Key(environment: environment, thread: thread))
    }
}

struct DrawerShell: View {
    let store: ScuttleStore
    private let previewRoute: ShellRoute?
    private let previewHome: Bool

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var preferences: WorkspacePreferences
    @State private var path: [ShellRoute] = []
    @State private var carryOverDraft = ""
    @State private var sheet: ShellSheet?
    @State private var queue = FollowUpQueue()
    @State private var failedDrafts = FailedDrafts()
    @State private var navigatingEnvId: String?

    init(store: ScuttleStore, preview: ShellRoute? = nil, open: Bool = false) {
        self.store = store
        self.previewRoute = open ? nil : preview
        self.previewHome = open
        _preferences = State(initialValue: WorkspacePreferences(store, snapshot: preview != nil || open))
    }

    private var attentionCount: Int {
        store.activeWorkspace.threads.count { thread in
            !preferences.archived(thread) && (thread.status.isNeedsInput || thread.unreadAt != nil)
        }
    }

    var body: some View {
        Group {
            if snapshot {
                snapshotBody
            } else {
                NavigationStack(path: $path) {
                    homeView
                        #if os(iOS)
                        .toolbar(.hidden, for: .navigationBar)
                        #endif
                        .navigationDestination(for: ShellRoute.self) { target in
                            destinationView(target)
                                #if os(iOS)
                                .toolbar(.hidden, for: .navigationBar)
                                .background(InteractivePopEnabler())
                                .simultaneousGesture(
                                    DragGesture(minimumDistance: 24)
                                        .onEnded { value in
                                            let dx = value.translation.width
                                            let dy = abs(value.translation.height)
                                            guard dy < abs(dx) * 0.5 else { return }
                                            let flick = dx > 36 && value.predictedEndTranslation.width > 120
                                            if dx > 64 || flick || dx < -140 { pop() }
                                        }
                                )
                                #endif
                        }
                }
            }
        }
        .overlay(alignment: .topTrailing) {
            if store.preferences.showPerfHud {
                PerfHudPill(perf: store.perf).padding(.top, 56).padding(.trailing, 12)
            }
        }
        .background(palette.chrome.ignoresSafeArea())
        .environment(preferences)
        .sheet(item: $sheet) { item in
            sheetContent(item)
                .environment(preferences)
                .scuttleSheet(palette: palette, detents: sheetDetents(item))
        }
        .alert("Couldn’t rename thread", isPresented: Binding(
            get: { preferences.renameError != nil },
            set: { if !$0 { preferences.renameError = nil } }
        )) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(preferences.renameError ?? "")
        }
        .background { QueueDelivery(store: store) }
        .environment(queue)
        .environment(failedDrafts)
        .onChange(of: store.activeEnvironmentId) {
            carryOverDraft = ""
            preferences = WorkspacePreferences(store)
            defer { navigatingEnvId = nil }
            guard navigatingEnvId != store.activeEnvironmentId else { return }
            if case .draft = path.last, store.activeEnvironment != nil { return }

            path.removeAll()
        }
    }

    @ViewBuilder private var snapshotBody: some View {
        if previewHome || previewRoute == nil {
            homeView
                .padding(ScuttleSnapshotView.insets)
                .background(palette.sidebar)
        } else if let previewRoute {
            destinationView(previewRoute)
                .padding(ScuttleSnapshotView.insets)
                .background(palette.canvas)
        }
    }

    private var homeView: some View {
        DrawerView(
            store: store,
            selected: path.last?.threadId,
            navigate: openRoute,
            present: { sheet = $0 },
            onArchiveActive: {
                if !path.isEmpty { path.removeLast() }
            }
        )
    }

    @ViewBuilder private func destinationView(_ target: ShellRoute) -> some View {
        switch target {
        case .thread(let id):
            ThreadScreen(
                store: store,
                threadId: id,
                initialDraft: carryOverDraft,
                badgeCount: attentionCount,
                goBack: pop,
                newThread: {
                    replaceTop(.draft(UUID()))
                },
                openSettings: { sheet = .settings },
                manageEnvironments: { sheet = .environments },
                moveEnvironment: { sheet = .move($0) },
                menu: { sheet = .threadMenu($0) }
            )
            .environment(\.openURL, OpenURLAction { url in
                guard url.scheme == "scuttle-thread" else { return .systemAction }
                guard let childId = url.host, childId != id,
                      store.activeWorkspace.threads.contains(where: { $0.id == childId }) else {
                    return .discarded
                }
                openRoute(store.activeEnvironmentId, .thread(childId))
                return .handled
            })
            .background(palette.canvas.ignoresSafeArea())
        case .draft(let draftId):
            DraftThreadCanvas(
                store: store,
                badgeCount: attentionCount,
                goBack: pop,
                manage: { sheet = .environments },
                openSettings: { sheet = .settings },
                startedEditing: {}
            ) { id, edits in
                guard path.last == .draft(draftId) else { return }
                carryOverDraft = edits
                preferences["last"] = id
                path[path.count - 1] = .thread(id)
            }
            .background(palette.canvas.ignoresSafeArea())
        }
    }

    @ViewBuilder private func sheetContent(_ item: ShellSheet) -> some View {
        switch item {
        case .environments:
            EnvironmentsSheet(store: store)
        case .settings:
            SettingsSheet(store: store)
        case .usage:
            NavigationStack {
                UsageSettingsView(store: store)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Done") { sheet = nil }
                        }
                    }
            }
        case .providers:
            NavigationStack {
                ProvidersSettingsView(store: store)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Done") { sheet = nil }
                        }
                    }
            }
        case .createBot:
            CreateBotSheet(store: store) { envId, threadId in
                sheet = nil
                openRoute(envId, .thread(threadId))
            }
        case .threadMenu(let thread):
            ThreadActionsSheet(store: store, thread: thread) {
                sheet = nil
                if preferences.archived(thread), path.last?.threadId == thread.id {
                    pop()
                }
            }
        case .move(let thread):
            MoveEnvironmentSheet(
                store: store, thread: thread,
                agent: store.activeWorkspace.agents.first { $0.threadId == thread.id })
        }
    }

    private func sheetDetents(_ item: ShellSheet) -> Set<PresentationDetent> {
        switch item {
        case .settings, .usage, .providers, .createBot: [.large]
        default: [.medium, .large]
        }
    }

    private func openRoute(_ envId: String?, _ target: ShellRoute) {
        carryOverDraft = ""
        if let id = target.threadId { preferences["last"] = id }
        if let envId, envId != store.activeEnvironmentId {
            navigatingEnvId = envId
            store.switchActiveEnvironment(envId)
        }
        path.append(target)
    }

    private func replaceTop(_ target: ShellRoute) {
        carryOverDraft = ""
        if path.isEmpty {
            path.append(target)
        } else {
            path[path.count - 1] = target
        }
    }

    private func pop() {
        #if os(iOS)
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        #endif
        if !path.isEmpty { path.removeLast() }
    }
}

#if os(iOS)
private struct InteractivePopEnabler: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> PopEnablerViewController {
        PopEnablerViewController()
    }

    func updateUIViewController(_ uiViewController: PopEnablerViewController, context: Context) {
        uiViewController.enableInteractivePop()
    }
}

private final class PopEnablerViewController: UIViewController, UIGestureRecognizerDelegate {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        enableInteractivePop()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        enableInteractivePop()
    }

    func enableInteractivePop() {
        guard let nav = navigationController ?? parent?.navigationController else { return }
        nav.interactivePopGestureRecognizer?.isEnabled = true
        nav.interactivePopGestureRecognizer?.delegate = self
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        let nav = navigationController ?? parent?.navigationController
        return (nav?.viewControllers.count ?? 0) > 1
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        true
    }
}
#endif
