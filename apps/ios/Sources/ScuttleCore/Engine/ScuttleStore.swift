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

public enum ThreadFilterMode: String, Sendable, CaseIterable, Identifiable, Hashable {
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

    mutating func applyStreamingDelta(_ delta: CoalescedTurnDelta, at now: Date) {
        let existingTurn = detail?.turns.last { $0.id == delta.turnId }
        if let existingTurn, existingTurn.status != "running" { return }

        if streaming?.turnId == delta.turnId {
            if !delta.assistantDelta.isEmpty {
                streaming?.assistantText.append(delta.assistantDelta)
            }
            if !delta.thinkingDelta.isEmpty {
                streaming?.thinkingText.append(delta.thinkingDelta)
            }
            streaming?.updatedAt = now
        } else {
            var assistant = existingTurn?.assistantMessage ?? ""
            var thinking = existingTurn?.thinkingText ?? ""
            if !delta.assistantDelta.isEmpty { assistant.append(delta.assistantDelta) }
            if !delta.thinkingDelta.isEmpty { thinking.append(delta.thinkingDelta) }
            streaming = StreamingState(
                turnId: delta.turnId,
                assistantText: assistant,
                thinkingText: thinking,
                updatedAt: now
            )
        }
    }
}

public struct EnvironmentConnectionState: Sendable, Equatable {
    public let environmentId: String
    public var transport: TransportTelemetry
    public var workspace: WorkspaceSnapshot?
    public var refreshing: Bool
    public var activeThreads: Int
    public var unreadApprovals: Int
    public var lastError: String?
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

struct PersistedSession: Codable, Sendable {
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
    public var activeEnvironmentId: String? {
        didSet {
            if oldValue != activeEnvironmentId { resetThreadRevisions() }
        }
    }
    public var connections: [String: EnvironmentConnectionState] = [:] {
        didSet {
            if !isInternalConnectionUpdate {
                workspaceGeneration &+= 1
                cachedThreadIndex = nil
                liveOverrides.removeAll(keepingCapacity: true)
            }
        }
    }
    public var threadDetails: [String: ThreadDetailState] = [:]

    private var perfVersion: UInt64 = 0
    private var liveVersion: UInt64 = 0

    public var perf: PerfHudSnapshot {
        _ = perfVersion
        return perfTracker.snapshot()
    }

    let cache: any KeyValueCache
    let httpTransport: any HTTPTransport
    let racer: TransportRacer
    let perfTracker = PerfTracker()
    let decoder = JSONDecoder()

    @ObservationIgnored let cacheWriter: BackgroundCacheWriter
    @ObservationIgnored var envClients: [String: EnvironmentClient] = [:]
    @ObservationIgnored var wsManager: WebSocketManager?
    @ObservationIgnored var coalescer: DeltaCoalescer?
    @ObservationIgnored var devicePollTask: Task<Void, Never>?
    @ObservationIgnored var threadDetailRevisions: [String: Int] = [:]
    @ObservationIgnored var approvalRevisions: [String: Int] = [:]
    @ObservationIgnored var settingsVersion = 0
    @ObservationIgnored var workspaceGeneration: UInt64 = 0
    @ObservationIgnored var isInternalConnectionUpdate = false
    @ObservationIgnored var cachedThreadIndex: ThreadIndex?
    @ObservationIgnored var liveOverrides: [String: [String: ThreadLive]] = [:]

    public init(
        cache: any KeyValueCache = DiskKeychainCache(),
        httpTransport: any HTTPTransport = URLSessionHTTPTransport(),
        enableSockets: Bool = true
    ) {
        self.cache = cache
        self.cacheWriter = BackgroundCacheWriter(cache: cache)
        self.httpTransport = httpTransport
        self.racer = TransportRacer(transport: httpTransport)

        if enableSockets {
            let coalescer = DeltaCoalescer(frameBudgetMs: 16) { [weak self] batch, durationMs in
                await self?.applyDeltaBatch(batch, durationMs: durationMs)
            }
            self.coalescer = coalescer
            self.wsManager = WebSocketManager(
                onEvent: { [weak self] envId, event in
                    if case .turnDelta(let delta) = event {
                        await coalescer.push(delta)
                        return
                    }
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
        var count = 0
        for env in environments where env.isOnline { count += 1 }
        return count
    }

    public func liveActivity(for threadId: String) -> ThreadLive? {
        _ = liveVersion
        guard let envId = activeEnvironmentId else { return nil }
        if let override = liveOverrides[envId]?[threadId] {
            return override
        }
        return ensureThreadIndex(for: envId).liveById[threadId]
    }

    public func filterCount(for filter: ThreadFilterMode) -> Int {
        if filter == .active {
            _ = liveVersion
        }
        guard let envId = activeEnvironmentId else { return 0 }
        return ensureThreadIndex(for: envId).count(for: filter)
    }

    public func filteredThreads(
        query: String,
        filter: ThreadFilterMode,
        projectId: String? = nil,
        includeArchived: Bool = false
    ) -> [ThreadItem] {
        if filter == .active {
            _ = liveVersion
        }
        guard let envId = activeEnvironmentId else { return [] }
        return ensureThreadIndex(for: envId).filtered(
            query: query, filter: filter, projectId: projectId, includeArchived: includeArchived)
    }

    public func recordUIInteraction(_ name: String, durationMs: Double) {
        perfTracker.record(name, durationMs: durationMs)
        publishPerfIfNeeded()
    }

    func recordPerf(_ name: String, since started: ContinuousClock.Instant, clock: ContinuousClock) {
        let elapsed = clock.now - started
        let ms = Double(elapsed.components.seconds) * 1000.0 + Double(elapsed.components.attoseconds) / 1e15
        perfTracker.record(name, durationMs: ms)
        publishPerfIfNeeded()
    }

    func publishPerfIfNeeded() {
        if preferences.showPerfHud {
            perfVersion &+= 1
        }
    }

    func bumpPerfVersion() {
        perfVersion &+= 1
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

    func setConnection(
        _ state: EnvironmentConnectionState,
        for envId: String,
        invalidatesThreads: Bool,
        clearsLiveOverrides: Bool = false
    ) {
        isInternalConnectionUpdate = true
        connections[envId] = state
        isInternalConnectionUpdate = false

        if clearsLiveOverrides {
            liveOverrides.removeValue(forKey: envId)
        }
        if invalidatesThreads {
            workspaceGeneration &+= 1
            if cachedThreadIndex?.envId == envId {
                cachedThreadIndex = nil
            }
        }
    }

    func updateWorkspaceCounts(_ state: inout EnvironmentConnectionState) {
        guard let ws = state.workspace else {
            state.activeThreads = 0
            state.unreadApprovals = 0
            return
        }
        var active = 0
        var approvals = 0
        for thread in ws.threads where thread.archivedAt == nil {
            if thread.status.isRunning {
                active += 1
            } else if thread.status.isNeedsInput {
                approvals += 1
            }
        }
        state.activeThreads = active
        state.unreadApprovals = approvals
    }

    func persistEncoded<T: Encodable & Sendable>(_ value: T, forKey key: String) {
        cacheWriter.write(value, forKey: key)
    }

    func persistRawData(_ data: Data, forKey key: String) {
        cacheWriter.writeData(data, forKey: key)
    }

    func flushCacheWrites() async {
        await cacheWriter.flush()
    }

    func persistEnvironments() {
        persistEncoded(environments, forKey: "environments")
        if let activeEnvironmentId {
            persistRawData(Data(activeEnvironmentId.utf8), forKey: "active_env_id")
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
        applyEventToThreadDetail(event: event, environmentId: environmentId)
    }

    func applyDeltaBatch(_ batch: [CoalescedTurnDelta], durationMs: Double) {
        perfTracker.record("ws.deltaBatch", durationMs: durationMs)
        if !batch.isEmpty && !threadDetails.isEmpty {
            let now = Date()
            for delta in batch {
                if threadDetails[delta.threadId] != nil {
                    threadDetails[delta.threadId]?.applyStreamingDelta(delta, at: now)
                }
            }
        }
        publishPerfIfNeeded()
    }

    func handleSocketStatus(environmentId: String, connected: Bool, attempt: Int) async {
        let count = await wsManager?.activeCount() ?? 0
        perfTracker.setActiveWsConnections(count)
        if var state = connections[environmentId] {
            state.transport = state.transport.withSocketState(connected: connected, reconnectAttempt: attempt)
            setConnection(state, for: environmentId, invalidatesThreads: false)
        }
        publishPerfIfNeeded()
    }

    func applyEventToWorkspace(envId: String, event: ServerPushEvent) {
        if case .threadLive(let live) = event {
            guard connections[envId]?.workspace != nil else { return }
            if liveOverrides[envId]?[live.threadId] == live { return }
            liveOverrides[envId, default: [:]][live.threadId] = live
            if let index = cachedThreadIndex, index.envId == envId {
                index.applyLiveUpdate(live)
            }
            liveVersion &+= 1
            return
        }

        guard var conn = connections[envId], let ws = conn.workspace else { return }
        var projects = ws.projects
        var threads = ws.threads
        var providers = ws.providers
        var agents = ws.agents
        var issues = ws.issues ?? []
        var threadsChanged = false

        switch event {
        case .projectUpserted(let p): upsert(&projects, p)
        case .projectDeleted(let id): projects.removeAll { $0.id == id }
        case .threadUpserted(let t):
            upsert(&threads, t, prepend: true)
            threadsChanged = true
        case .threadDeleted(let id):
            threads.removeAll { $0.id == id }
            threadsChanged = true
        case .providerUpdated(let p): upsert(&providers, p)
        case .agentUpserted(let a): upsert(&agents, a)
        case .agentDeleted(let id): agents.removeAll { $0.id == id }
        case .issueUpserted(let i): upsert(&issues, i)
        case .issueDeleted(let id): issues.removeAll { $0.id == id }
        default:
            return
        }

        conn.workspace = WorkspaceSnapshot(
            projects: projects,
            threads: threads,
            providers: providers,
            agents: agents,
            issues: issues,
            live: ws.live
        )
        if threadsChanged {
            updateWorkspaceCounts(&conn)
        }
        setConnection(conn, for: envId, invalidatesThreads: threadsChanged)
    }

    func applyEventToThreadDetail(event: ServerPushEvent, environmentId: String? = nil) {
        switch event {
        case .turnUpserted(let turn):
            for approval in turn.approvals where !approval.isPending {
                approvalRevisions[approval.id, default: 0] += 1
            }
            if turn.status != "running", let coalescer {
                Task { await coalescer.clearTurn(turn.id) }
            }
            threadDetailRevisions[turn.threadId, default: 0] += 1
            guard var state = threadDetails[turn.threadId], var detail = state.detail else { return }
            upsert(&detail.turns, turn)
            if state.streaming?.turnId == turn.id && turn.status != "running" { state.streaming = nil }
            state.detail = detail
            threadDetails[turn.threadId] = state
        case .threadUpserted(let thread):
            threadDetailRevisions[thread.id, default: 0] += 1
            guard threadDetails[thread.id]?.detail != nil else { return }
            threadDetails[thread.id]?.detail?.thread = thread
        case .turnActivity(let activity):
            threadDetailRevisions[activity.threadId, default: 0] += 1
            guard var detail = threadDetails[activity.threadId]?.detail,
                let index = detail.turns.lastIndex(where: { $0.id == activity.turnId })
            else { return }
            upsert(&detail.turns[index].activities, activity)
            threadDetails[activity.threadId]?.detail = detail
        case .approvalUpdated(let approval):
            threadDetailRevisions[approval.threadId, default: 0] += 1
            if !approval.isPending { approvalRevisions[approval.id, default: 0] += 1 }
            applyApproval(approval, environmentId: environmentId ?? activeEnvironmentId)
        case .environmentHandoff(let handoff):
            threadDetailRevisions[handoff.threadId, default: 0] += 1
            guard let detail = threadDetails[handoff.threadId]?.detail else { return }
            var handoffs = detail.environmentHandoffs ?? []
            upsert(&handoffs, handoff)
            threadDetails[handoff.threadId]?.detail = ThreadDetail(
                thread: detail.thread, turns: detail.turns, environmentHandoffs: handoffs)
        default:
            break
        }
    }

    private func ensureThreadIndex(for envId: String) -> ThreadIndex {
        _ = connections.isEmpty
        if let cached = cachedThreadIndex,
           cached.envId == envId,
           cached.generation == workspaceGeneration {
            return cached
        }
        let built = ThreadIndex(
            envId: envId,
            generation: workspaceGeneration,
            workspace: connections[envId]?.workspace ?? WorkspaceSnapshot(),
            liveOverrides: liveOverrides[envId]
        )
        cachedThreadIndex = built
        return built
    }
}
