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
    case environments, settings, threadMenu(ThreadItem), move(ThreadItem)

    var id: String {
        switch self {
        case .environments: "environments"
        case .settings: "settings"
        case .threadMenu(let item): "menu-\(item.id)"
        case .move(let item): "move-\(item.id)"
        }
    }
}

@MainActor @Observable
final class WorkspacePreferences {
    var renameError: String?
    private let defaults: UserDefaults?
    private let key: String
    private let namesKey: String
    private var names: [String: String]
    private var values: [String: String] {
        didSet { defaults?.set(values, forKey: key) }
    }

    init(_ store: ScuttleStore, snapshot: Bool = false) {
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

    func isFavoriteModel(_ id: String) -> Bool { values["favModel.\(id)"] == "true" }
    func toggleFavoriteModel(_ id: String) {
        values["favModel.\(id)"] = isFavoriteModel(id) ? nil : "true"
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
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var preferences: WorkspacePreferences
    @State private var route: ShellRoute
    @State private var carryOverDraft = ""
    @State private var open: Bool
    @State private var sheet: ShellSheet?
    @State private var crossed = false
    @GestureState(resetTransaction: Transaction(animation: Motion.snappy)) private var drag: CGFloat = 0
    @State private var restoring: Bool
    @State private var queue = FollowUpQueue()
    @State private var failedDrafts = FailedDrafts()

    init(store: ScuttleStore, preview: ShellRoute? = nil, open: Bool = false) {
        self.store = store
        let prefs = WorkspacePreferences(store, snapshot: preview != nil)
        _preferences = State(initialValue: prefs)
        _open = State(initialValue: open)
        _restoring = State(initialValue: preview == nil && store.activeConnection?.workspace == nil)
        _route = State(initialValue: preview ?? Self.initialRoute(store, prefs))
    }

    private static func initialRoute(_ store: ScuttleStore, _ prefs: WorkspacePreferences) -> ShellRoute {
        let last = store.activeWorkspace.threads.first { $0.id == prefs["last"] && !prefs.archived($0) }
        return last.map { .thread($0.id) } ?? .draft(UUID())
    }

    var body: some View {
        GeometryReader { proxy in
            let width = max(1, min(324, proxy.size.width - 69))
            let x = min(width, max(0, (open ? width : 0) + drag))
            let progress = x / width
            ZStack(alignment: .leading) {
                drawer(width)
                    .offset(x: reduceMotion ? 0 : -24 * (1 - progress))
                    .opacity(reduceMotion ? progress : 0.6 + 0.4 * progress)
                    .zIndex(reduceMotion && open ? 1 : 0)
                    .allowsHitTesting(open)
                    .accessibilityHidden(!open)

                canvas
                    .id(route)
                    .padding(snapshot ? ScuttleSnapshotView.insets : EdgeInsets())
                    .transition(.identity)
                    .frame(width: proxy.size.width, height: proxy.size.height)
                    .background(palette.canvas.ignoresSafeArea())
                    .overlay(alignment: .topTrailing) {
                        if store.preferences.showPerfHud {
                            PerfHudPill(perf: store.perf).padding(.top, 56).padding(.trailing, 12)
                        }
                    }
                    .accessibilityHidden(open)
                    .allowsHitTesting(!open)
                    .overlay {
                        Color.black.opacity((palette.isDark ? 0.42 : 0.18) * progress).allowsHitTesting(false)
                    }
                    .clipShape(
                        UnevenRoundedRectangle(
                            topLeadingRadius: 44 * progress, bottomLeadingRadius: 44 * progress, style: .continuous
                        )
                    )
                    .offset(x: reduceMotion ? 0 : x)

                if open {
                    Button {
                        toggle(false)
                    } label: {
                        Color.clear.contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .frame(width: proxy.size.width - width)
                    .offset(x: width)
                    .accessibilityLabel("Close threads")
                }
            }
            .simultaneousGesture(pan(width))
            .clipped()
        }
        .background((open ? palette.chrome : palette.canvas).ignoresSafeArea())
        .accessibilityHidden(sheet != nil)
        .environment(preferences)
        .sheet(item: $sheet) { item in
            sheetContent(item)
                .environment(preferences)
                .scuttleSheet(palette: palette, detents: item.id == "settings" ? [.large] : [.medium, .large])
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
            if route.threadId != nil || restoring {
                restoring = store.activeConnection?.workspace == nil
                route = Self.initialRoute(store, preferences)
            }
        }
        .onChange(of: store.activeConnection?.workspace != nil) {
            if restoring, store.activeConnection?.workspace != nil {
                restoring = false
                route = Self.initialRoute(store, preferences)
            }
        }
    }

    private func drawer(_ width: CGFloat) -> some View {
        DrawerView(
            store: store, selected: route.threadId, navigate: navigate, present: { sheet = $0 },
            onArchiveActive: { navigate(Self.initialRoute(store, preferences)) })
            .id(store.activeEnvironmentId)
            .padding(snapshot ? ScuttleSnapshotView.insets : EdgeInsets())
            .frame(width: width)
            .background(palette.sidebar.ignoresSafeArea())
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(open ? .isModal : [])
            .accessibilityAction(.escape) { toggle(false) }
    }

    @ViewBuilder private var canvas: some View {
        switch route {
        case .thread(let id):
            ThreadScreen(store: store, threadId: id, initialDraft: carryOverDraft,
                openDrawer: { toggle(true) },
                newThread: {
                    Haptics.selection(enabled: store.preferences.hapticsEnabled)
                    navigate(.draft(UUID()))
                },
                openSettings: { sheet = .settings },
                menu: { sheet = .threadMenu($0) })
        case .draft(let draftId):
            DraftThreadCanvas(
                store: store, openDrawer: { toggle(true) }, manage: { sheet = .environments },
                openSettings: { sheet = .settings },
                startedEditing: { restoring = false }
            ) { id, edits in
                guard route == .draft(draftId) else { return }
                navigate(.thread(id))
                carryOverDraft = edits
            }
        }
    }

    @ViewBuilder private func sheetContent(_ item: ShellSheet) -> some View {
        switch item {
        case .environments: EnvironmentsSheet(store: store)
        case .settings: SettingsSheet(store: store)
        case .threadMenu(let thread):
            ThreadActionsSheet(store: store, thread: thread) {
                sheet = nil
                if preferences.archived(thread), route.threadId == thread.id {
                    navigate(Self.initialRoute(store, preferences))
                }
            }
        case .move(let thread):
            MoveEnvironmentSheet(
                store: store, thread: thread,
                agent: store.activeWorkspace.agents.first { $0.threadId == thread.id })
        }
    }

    private func navigate(_ target: ShellRoute) {
        restoring = false
        carryOverDraft = ""
        preferences["last"] = target.threadId ?? ""
        route = target
        if open { toggle(false) }
    }

    private func toggle(_ value: Bool) {
        #if os(iOS)
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        #endif
        withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : Motion.snappy) { open = value }
    }

    private func pan(_ width: CGFloat) -> some Gesture {
        func horizontal(_ value: DragGesture.Value) -> Bool {
            let start = value.startLocation.x
            return (open ? start >= width : start <= 20)
                && abs(value.translation.width) > abs(value.translation.height) * 1.5
        }

        return DragGesture(minimumDistance: 8)
            .updating($drag) { value, offset, _ in
                if horizontal(value), !reduceMotion { offset = value.translation.width }
            }
            .onChanged { value in
                guard horizontal(value), !open, !crossed, value.translation.width >= width * 0.35 else { return }
                crossed = true
                Haptics.selection(enabled: store.preferences.hapticsEnabled)
            }
            .onEnded { value in
                defer { crossed = false }
                guard horizontal(value) else { return }
                let direction: CGFloat = open ? -1 : 1
                if direction * value.translation.width > width * 0.35 || direction * value.velocity.width > 600 {
                    if !open && !crossed { Haptics.selection(enabled: store.preferences.hapticsEnabled) }
                    toggle(!open)
                }
            }
    }
}
