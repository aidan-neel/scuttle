import Foundation
import Observation

public enum ScuttleThemeID: String, Codable, Sendable, CaseIterable, Identifiable {
    case obsidian
    case obsidianPaper = "obsidian-paper"
    case midnight
    case nord
    case espresso
    case daylight
    case paper

    public var id: String { rawValue }
}

public enum AuthState: Sendable, Equatable {
    case hydrating
    case signedOut
    case devicePending(userCode: String, verificationUri: String, verificationUriComplete: String)
    case signedIn(user: CloudUser, sessionToken: String, connectURL: String)
    case directOnly(directURL: String, label: String)

    public var hasAccess: Bool {
        switch self {
        case .signedIn, .directOnly: return true
        default: return false
        }
    }
}

public enum ThreadFilterMode: String, Sendable, CaseIterable, Identifiable {
    case all = "All"
    case active = "Live"
    case needsInput = "Needs Input"
    case pinned = "Pinned"

    public var id: String { rawValue }
}

public struct StreamingState: Sendable, Equatable {
    public let turnId: String
    public var assistantText: String
    public var thinkingText: String
    public var updatedAt: Date
}

public struct ThreadDetailState: Sendable, Equatable {
    public var detail: ThreadDetail?
    public var loading: Bool
    public var error: String?
    public var streaming: StreamingState?
}

public struct EnvironmentConnectionState: Sendable, Equatable {
    public let environmentId: String
    public var transport: TransportTelemetry
    public var workspace: WorkspaceSnapshot?
    public var refreshing: Bool
    public var activeThreads: Int
    public var unreadApprovals: Int
}

public struct UserPreferences: Codable, Sendable, Equatable {
    public var theme: ScuttleThemeID
    public var hapticsEnabled: Bool
    public var connectURL: String
    public var showPerfHud: Bool

    public static let `default` = UserPreferences(
        theme: .obsidian,
        hapticsEnabled: true,
        connectURL: ConnectClient.defaultBaseURL,
        showPerfHud: false
    )
}

struct PersistedSession: Codable {
    let kind: String
    let user: CloudUser?
    let connectURL: String?
    let directURL: String?
    let label: String?
}

@MainActor
@Observable
public final class ScuttleStore {
    public var auth: AuthState = .hydrating
    public var preferences: UserPreferences = .default
    public var environments: [LinkedEnvironment] = []
    public var environmentsLoading = false
    public var environmentsError: String?
    public var activeEnvironmentId: String?
    public var connections: [String: EnvironmentConnectionState] = [:]
    public var threadDetails: [String: ThreadDetailState] = [:]
    public var perf: PerfHudSnapshot = .empty

    let cache: any KeyValueCache
    let httpTransport: any HTTPTransport
    let racer: TransportRacer
    let perfTracker = PerfTracker()
    let encoder = JSONEncoder()
    let decoder = JSONDecoder()

    @ObservationIgnored var envClients: [String: EnvironmentClient] = [:]
    @ObservationIgnored var wsManager: WebSocketManager?
    @ObservationIgnored var coalescer: DeltaCoalescer?
    @ObservationIgnored var devicePollTask: Task<Void, Never>?
    @ObservationIgnored var settingsVersion = 0
    @ObservationIgnored var cachedThreadIndex: (envId: String, count: Int, entries: [(ThreadItem, String)])?

    public init(
        cache: any KeyValueCache = DiskKeychainCache(),
        httpTransport: any HTTPTransport = URLSessionHTTPTransport(),
        enableSockets: Bool = true
    ) {
        self.cache = cache
        self.httpTransport = httpTransport
        self.racer = TransportRacer(transport: httpTransport)

        if enableSockets {
            self.coalescer = DeltaCoalescer(frameBudgetMs: 16) { [weak self] batch, durationMs in
                await self?.applyDeltaBatch(batch, durationMs: durationMs)
            }
            self.wsManager = WebSocketManager(
                onEvent: { [weak self] envId, event in
                    await self?.handleServerEvent(environmentId: envId, event: event)
                },
                onStatus: { [weak self] envId, connected, attempt in
                    await self?.handleSocketStatus(environmentId: envId, connected: connected, attempt: attempt)
                }
            )
        }
    }

    public var activeEnvironment: LinkedEnvironment? {
        guard let id = activeEnvironmentId else { return nil }
        return environments.first { $0.id == id }
    }

    public var activeConnection: EnvironmentConnectionState? {
        guard let id = activeEnvironmentId else { return nil }
        return connections[id]
    }

    public var activeWorkspace: WorkspaceSnapshot {
        activeConnection?.workspace ?? WorkspaceSnapshot()
    }

    public var onlineEnvironmentCount: Int {
        environments.filter(\.isOnline).count
    }

    public func liveActivity(for threadId: String) -> ThreadLive? {
        activeWorkspace.live?.first { $0.threadId == threadId }
    }

    public func filteredThreads(
        query: String,
        filter: ThreadFilterMode,
        projectId: String? = nil
    ) -> [ThreadItem] {
        let workspace = activeWorkspace
        let envId = activeEnvironmentId ?? ""
        let indexed: [(ThreadItem, String)]
        if let cached = cachedThreadIndex, cached.envId == envId, cached.count == workspace.threads.count {
            indexed = cached.entries
        } else {
            let built = workspace.threads
                .filter { $0.archivedAt == nil }
                .sorted { lhs, rhs in
                    let lp = lhs.pinnedAt != nil
                    let rp = rhs.pinnedAt != nil
                    if lp != rp { return lp }
                    return lhs.updatedAt > rhs.updatedAt
                }
                .map { ($0, "\($0.title) \($0.projectName) \($0.branch)".lowercased()) }
            cachedThreadIndex = (envId, workspace.threads.count, built)
            indexed = built
        }

        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if needle.isEmpty && filter == .all && projectId == nil {
            return indexed.map(\.0)
        }

        let liveById = Dictionary(uniqueKeysWithValues: (workspace.live ?? []).map { ($0.threadId, $0) })
        var results: [ThreadItem] = []
        results.reserveCapacity(indexed.count)

        for (thread, searchText) in indexed {
            if let projectId, thread.projectId != projectId { continue }
            switch filter {
            case .all: break
            case .active:
                let active = thread.status.isRunning || (liveById[thread.id]?.isActive == true)
                if !active { continue }
            case .needsInput:
                if !thread.status.isNeedsInput { continue }
            case .pinned:
                if thread.pinnedAt == nil { continue }
            }
            if !needle.isEmpty && !searchText.contains(needle) { continue }
            results.append(thread)
        }
        return results
    }

    public func recordUIInteraction(_ name: String, durationMs: Double) {
        perfTracker.record(name, durationMs: durationMs)
        perf = perfTracker.snapshot()
    }

    func recordPerf(_ name: String, since started: ContinuousClock.Instant, clock: ContinuousClock) {
        let elapsed = clock.now - started
        let ms = Double(elapsed.components.seconds) * 1000.0 + Double(elapsed.components.attoseconds) / 1e15
        perfTracker.record(name, durationMs: ms)
        perf = perfTracker.snapshot()
    }

    func makeConnectClient() -> ConnectClient {
        ConnectClient(baseURL: preferences.connectURL, transport: httpTransport)
    }

    func makeConnectionState(for env: LinkedEnvironment, workspace: WorkspaceSnapshot?) -> EnvironmentConnectionState {
        let transport = TransportTelemetry(
            route: env.isOnline ? .connecting : .offline,
            directURL: env.reachability,
            relayAvailable: env.relayConnected == true
        )
        var state = EnvironmentConnectionState(
            environmentId: env.id,
            transport: transport,
            workspace: workspace,
            refreshing: false,
            activeThreads: 0,
            unreadApprovals: 0
        )
        updateWorkspaceCounts(&state)
        return state
    }

    func updateWorkspaceCounts(_ state: inout EnvironmentConnectionState) {
        guard let ws = state.workspace else {
            state.activeThreads = 0
            state.unreadApprovals = 0
            return
        }
        state.activeThreads = ws.threads.filter { $0.archivedAt == nil && $0.status.isRunning }.count
        state.unreadApprovals = ws.threads.filter { $0.archivedAt == nil && $0.status.isNeedsInput }.count
    }

    func persistEnvironments() {
        if let data = try? encoder.encode(environments) {
            cache.writeData(data, forKey: "environments")
        }
        if let activeEnvironmentId {
            cache.writeData(Data(activeEnvironmentId.utf8), forKey: "active_env_id")
        }
    }

    func upsert<T: Identifiable>(_ array: inout [T], _ item: T, prepend: Bool = false) {
        if let idx = array.firstIndex(where: { $0.id == item.id }) {
            array[idx] = item
        } else if prepend {
            array.insert(item, at: 0)
        } else {
            array.append(item)
        }
    }

    func handleServerEvent(environmentId: String, event: ServerPushEvent) async {
        if case .turnDelta(let delta) = event {
            await coalescer?.push(delta)
            return
        }
        applyEventToWorkspace(envId: environmentId, event: event)
        applyEventToThreadDetail(event: event)
    }

    func applyDeltaBatch(_ batch: [CoalescedTurnDelta], durationMs: Double) {
        perfTracker.record("ws.deltaBatch", durationMs: durationMs)
        let now = Date()
        for delta in batch {
            guard var state = threadDetails[delta.threadId] else { continue }
            let sameTurn = state.streaming?.turnId == delta.turnId
            let existingTurn = state.detail?.turns.first { $0.id == delta.turnId }
            let baseAssistant = sameTurn ? (state.streaming?.assistantText ?? "") : (existingTurn?.assistantMessage ?? "")
            let baseThinking = sameTurn ? (state.streaming?.thinkingText ?? "") : (existingTurn?.thinkingText ?? "")
            state.streaming = StreamingState(
                turnId: delta.turnId,
                assistantText: delta.assistantDelta.isEmpty ? baseAssistant : baseAssistant + delta.assistantDelta,
                thinkingText: delta.thinkingDelta.isEmpty ? baseThinking : baseThinking + delta.thinkingDelta,
                updatedAt: now
            )
            threadDetails[delta.threadId] = state
        }
        perf = perfTracker.snapshot()
    }

    func handleSocketStatus(environmentId: String, connected: Bool, attempt: Int) async {
        let count = await wsManager?.activeCount() ?? 0
        perfTracker.setActiveWsConnections(count)
        if var state = connections[environmentId] {
            state.transport = state.transport.withSocketState(connected: connected, reconnectAttempt: attempt)
            connections[environmentId] = state
        }
        perf = perfTracker.snapshot()
    }

    func applyEventToWorkspace(envId: String, event: ServerPushEvent) {
        guard var conn = connections[envId], let ws = conn.workspace else { return }
        var projects = ws.projects
        var threads = ws.threads
        var providers = ws.providers
        var agents = ws.agents
        var issues = ws.issues ?? []
        var live = ws.live ?? []

        switch event {
        case .projectUpserted(let p): upsert(&projects, p)
        case .projectDeleted(let id): projects.removeAll { $0.id == id }
        case .threadUpserted(let t): upsert(&threads, t, prepend: true)
        case .threadDeleted(let id): threads.removeAll { $0.id == id }
        case .providerUpdated(let p): upsert(&providers, p)
        case .agentUpserted(let a): upsert(&agents, a)
        case .agentDeleted(let id): agents.removeAll { $0.id == id }
        case .issueUpserted(let i): upsert(&issues, i)
        case .issueDeleted(let id): issues.removeAll { $0.id == id }
        case .threadLive(let l):
            if let idx = live.firstIndex(where: { $0.threadId == l.threadId }) { live[idx] = l } else { live.append(l) }
        default:
            return
        }

        conn.workspace = WorkspaceSnapshot(projects: projects, threads: threads, providers: providers, agents: agents, issues: issues, live: live)
        updateWorkspaceCounts(&conn)
        connections[envId] = conn
        if envId == activeEnvironmentId { cachedThreadIndex = nil }
    }

    func applyEventToThreadDetail(event: ServerPushEvent) {
        switch event {
        case .turnUpserted(let turn):
            guard var state = threadDetails[turn.threadId], let detail = state.detail else { return }
            var turns = detail.turns
            upsert(&turns, turn)
            if state.streaming?.turnId == turn.id && turn.status != "running" { state.streaming = nil }
            state.detail = ThreadDetail(
                thread: detail.thread,
                turns: turns,
                environmentHandoffs: detail.environmentHandoffs
            )
            threadDetails[turn.threadId] = state
        case .threadUpserted(let thread):
            guard var state = threadDetails[thread.id], let detail = state.detail else { return }
            state.detail = ThreadDetail(
                thread: thread,
                turns: detail.turns,
                environmentHandoffs: detail.environmentHandoffs
            )
            threadDetails[thread.id] = state
        case .environmentHandoff(let handoff):
            guard var state = threadDetails[handoff.threadId], let detail = state.detail else { return }
            var handoffs = detail.environmentHandoffs ?? []
            upsert(&handoffs, handoff)
            state.detail = ThreadDetail(
                thread: detail.thread,
                turns: detail.turns,
                environmentHandoffs: handoffs
            )
            threadDetails[handoff.threadId] = state
        default:
            break
        }
    }
}
