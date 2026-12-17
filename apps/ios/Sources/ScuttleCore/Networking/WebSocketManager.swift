import Foundation

public actor WebSocketManager {
    public typealias URLResolver = @Sendable () async -> URL?
    public typealias EventHandler = @Sendable (String, ServerPushEvent) async -> Void
    public typealias StatusHandler = @Sendable (String, Bool, Int) async -> Void

    private struct ConnectionEntry {
        let environmentId: String
        var resolver: URLResolver
        var task: Task<Void, Never>?
        var socket: URLSessionWebSocketTask?
        var generation: UInt64 = 0
        var connected: Bool = false
        var lastTouched: Date = Date()
    }

    private let maxWarmSockets: Int
    private let session: URLSession
    private let onEvent: EventHandler
    private let onStatus: StatusHandler
    private var entries: [String: ConnectionEntry] = [:]
    private var generationCounter: UInt64 = 0

    public init(
        maxWarmSockets: Int = 3,
        session: URLSession = .shared,
        onEvent: @escaping EventHandler,
        onStatus: @escaping StatusHandler
    ) {
        self.maxWarmSockets = maxWarmSockets
        self.session = session
        self.onEvent = onEvent
        self.onStatus = onStatus
    }

    public func ensureConnected(environmentId: String, resolveURL: @escaping URLResolver) {
        if var existing = entries[environmentId] {
            existing.lastTouched = Date()
            existing.resolver = resolveURL
            entries[environmentId] = existing
            if let task = existing.task, !task.isCancelled {
                if existing.connected, let socket = existing.socket {
                    let generation = existing.generation
                    Task { [weak self] in
                        await self?.verifyLiveness(
                            environmentId: environmentId, generation: generation, socket: socket)
                    }
                    return
                }
                if existing.socket == nil, !existing.connected {
                    return
                }
            }
            startConnection(environmentId: environmentId, reportDisconnect: existing.connected)
            return
        }

        evictIfNeeded(keeping: environmentId)
        let generation = nextGeneration()
        var entry = ConnectionEntry(environmentId: environmentId, resolver: resolveURL, generation: generation)
        entry.task = makeTask(environmentId: environmentId, generation: generation, notifyDisconnect: false)
        entries[environmentId] = entry
    }

    public func reconnect(environmentId: String, resolveURL: URLResolver? = nil) {
        if entries[environmentId] == nil {
            guard let resolveURL else { return }
            evictIfNeeded(keeping: environmentId)
            let generation = nextGeneration()
            var entry = ConnectionEntry(environmentId: environmentId, resolver: resolveURL, generation: generation)
            entry.task = makeTask(environmentId: environmentId, generation: generation, notifyDisconnect: false)
            entries[environmentId] = entry
            return
        }
        guard var entry = entries[environmentId] else { return }
        if let resolveURL { entry.resolver = resolveURL }
        let wasConnected = entry.connected
        entry.task?.cancel()
        entry.socket?.cancel(with: .goingAway, reason: nil)
        entry.lastTouched = Date()
        entry.generation = nextGeneration()
        entry.connected = false
        entry.socket = nil
        let generation = entry.generation
        entry.task = makeTask(environmentId: environmentId, generation: generation, notifyDisconnect: wasConnected)
        entries[environmentId] = entry
    }

    public func reconnectAll() {
        for id in Array(entries.keys) {
            reconnect(environmentId: id)
        }
    }

    public func disconnect(environmentId: String) {
        guard let entry = entries.removeValue(forKey: environmentId) else { return }
        entry.task?.cancel()
        entry.socket?.cancel(with: .goingAway, reason: nil)
        if entry.connected {
            let statusHandler = onStatus
            Task { await statusHandler(environmentId, false, 0) }
        }
    }

    public func disconnectAll() {
        for id in Array(entries.keys) {
            disconnect(environmentId: id)
        }
    }

    public func suspendAll() {
        let statusHandler = onStatus
        for id in Array(entries.keys) {
            guard var entry = entries[id] else { continue }
            let wasConnected = entry.connected
            entry.task?.cancel()
            entry.socket?.cancel(with: .goingAway, reason: nil)
            entry.generation = nextGeneration()
            entry.connected = false
            entry.socket = nil
            entry.task = nil
            entry.lastTouched = Date()
            entries[id] = entry
            if wasConnected {
                Task { await statusHandler(id, false, 0) }
            }
        }
    }

    public func activeCount() -> Int {
        entries.values.filter(\.connected).count
    }

    func connectionGeneration(for environmentId: String) -> UInt64? {
        entries[environmentId]?.generation
    }

    func isSocketConnected(for environmentId: String) -> Bool {
        entries[environmentId]?.connected ?? false
    }

    private func nextGeneration() -> UInt64 {
        generationCounter &+= 1
        return generationCounter
    }

    private func makeTask(
        environmentId: String,
        generation: UInt64,
        notifyDisconnect: Bool
    ) -> Task<Void, Never> {
        let handler = onStatus
        return Task { [weak self] in
            if notifyDisconnect {
                await handler(environmentId, false, 0)
            }
            await self?.runLoop(environmentId: environmentId, generation: generation)
        }
    }

    private func startConnection(environmentId: String, reportDisconnect: Bool) {
        guard var entry = entries[environmentId] else { return }
        entry.task?.cancel()
        entry.socket?.cancel(with: .goingAway, reason: nil)
        let notifyDisconnect = reportDisconnect || entry.connected
        entry.lastTouched = Date()
        entry.generation = nextGeneration()
        entry.connected = false
        entry.socket = nil
        let generation = entry.generation
        entry.task = makeTask(
            environmentId: environmentId, generation: generation, notifyDisconnect: notifyDisconnect)
        entries[environmentId] = entry
    }

    private func evictIfNeeded(keeping keepId: String) {
        while entries.count >= maxWarmSockets {
            let candidate = entries.values
                .filter { $0.environmentId != keepId }
                .min { $0.lastTouched < $1.lastTouched }
            guard let victim = candidate else { break }
            disconnect(environmentId: victim.environmentId)
        }
    }

    private func isCurrent(_ environmentId: String, _ generation: UInt64) -> Bool {
        entries[environmentId]?.generation == generation
    }

    private func installSocket(
        _ socket: URLSessionWebSocketTask,
        environmentId: String,
        generation: UInt64
    ) -> Bool {
        guard isCurrent(environmentId, generation) else { return false }
        entries[environmentId]?.socket = socket
        entries[environmentId]?.connected = false
        return true
    }

    private func markConnected(
        environmentId: String,
        generation: UInt64,
        socket: URLSessionWebSocketTask
    ) async {
        guard isCurrent(environmentId, generation),
              entries[environmentId]?.socket === socket,
              entries[environmentId]?.connected == false else { return }
        entries[environmentId]?.connected = true
        await onStatus(environmentId, true, 0)
    }

    private func runLoop(environmentId: String, generation: UInt64) async {
        var attempt = 0
        while !Task.isCancelled, isCurrent(environmentId, generation) {
            guard let resolver = entries[environmentId]?.resolver else { return }
            guard let url = await resolver() else {
                guard !Task.isCancelled, isCurrent(environmentId, generation) else { return }
                attempt += 1
                await onStatus(environmentId, false, attempt)
                await backoff(attempt: attempt)
                continue
            }
            guard !Task.isCancelled, isCurrent(environmentId, generation) else { return }

            let socket = session.webSocketTask(with: url)
            guard installSocket(socket, environmentId: environmentId, generation: generation) else {
                socket.cancel(with: .goingAway, reason: nil)
                return
            }
            socket.resume()
            attempt = 0

            let heartbeat = Task { [weak self] in
                await self?.heartbeat(
                    environmentId: environmentId, generation: generation, socket: socket)
            }

            do {
                while !Task.isCancelled, isCurrent(environmentId, generation) {
                    let message = try await socket.receive()
                    guard !Task.isCancelled, isCurrent(environmentId, generation) else { break }
                    await markConnected(
                        environmentId: environmentId, generation: generation, socket: socket)
                    let data: Data
                    switch message {
                    case .string(let text):
                        data = Data(text.utf8)
                    case .data(let raw):
                        data = raw
                    @unknown default:
                        continue
                    }
                    let event = PushEventDecoder.decode(data)
                    if event != .ignored {
                        await onEvent(environmentId, event)
                    }
                }
            } catch {
            }

            heartbeat.cancel()
            socket.cancel(with: .goingAway, reason: nil)
            guard isCurrent(environmentId, generation),
                  entries[environmentId]?.socket === socket else { return }
            entries[environmentId]?.socket = nil
            entries[environmentId]?.connected = false
            if Task.isCancelled { break }
            attempt += 1
            await onStatus(environmentId, false, attempt)
            await backoff(attempt: attempt)
        }
    }

    private func heartbeat(
        environmentId: String,
        generation: UInt64,
        socket: URLSessionWebSocketTask
    ) async {
        var initial = true
        while !Task.isCancelled {
            guard isCurrent(environmentId, generation),
                  entries[environmentId]?.socket === socket else { return }
            do {
                try await PingAwaiter().wait(on: socket, timeout: initial ? .seconds(4.0) : .seconds(5.0))
                if initial {
                    initial = false
                    await markConnected(
                        environmentId: environmentId, generation: generation, socket: socket)
                }
            } catch {
                socket.cancel(with: .goingAway, reason: nil)
                return
            }
            do { try await Task.sleep(for: .seconds(25)) } catch { return }
        }
    }

    private func verifyLiveness(
        environmentId: String,
        generation: UInt64,
        socket: URLSessionWebSocketTask
    ) async {
        guard isCurrent(environmentId, generation), entries[environmentId]?.socket === socket else { return }
        do {
            try await PingAwaiter().wait(on: socket, timeout: .seconds(4))
        } catch {
            guard isCurrent(environmentId, generation), entries[environmentId]?.socket === socket else { return }
            startConnection(environmentId: environmentId, reportDisconnect: true)
        }
    }

    private func backoff(attempt: Int) async {
        let exponent = min(max(0, attempt - 1), 4)
        let baseMs = min(8000, 400 * (1 << exponent))
        let jitter = Int.random(in: 0..<180)
        try? await Task.sleep(for: .milliseconds(baseMs + jitter))
    }
}

private final class PingAwaiter: @unchecked Sendable {
    private enum Outcome: Sendable {
        case success
        case timedOut
        case failed
    }

    private let lock = NSLock()
    private var outcome: Outcome?
    private var continuation: CheckedContinuation<Void, any Error>?

    func wait(on socket: URLSessionWebSocketTask, timeout: Duration) async throws {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                if let outcome = self.register(continuation) {
                    Self.resume(continuation, with: outcome)
                    return
                }
                socket.sendPing { [weak self] error in
                    self?.settle(error == nil ? .success : .failed)
                }
                Task { [weak self] in
                    do { try await Task.sleep(for: timeout) } catch { return }
                    self?.settle(.timedOut)
                }
            }
        } onCancel: {
            self.settle(.failed)
        }
    }

    private func register(_ continuation: CheckedContinuation<Void, any Error>) -> Outcome? {
        lock.lock()
        defer { lock.unlock() }
        if let outcome { return outcome }
        self.continuation = continuation
        return nil
    }

    private func settle(_ newOutcome: Outcome) {
        lock.lock()
        guard outcome == nil else { lock.unlock(); return }
        outcome = newOutcome
        let waiting = continuation
        continuation = nil
        lock.unlock()
        if let waiting {
            Self.resume(waiting, with: newOutcome)
        }
    }

    private static func resume(_ continuation: CheckedContinuation<Void, any Error>, with outcome: Outcome) {
        switch outcome {
        case .success:
            continuation.resume()
        case .timedOut:
            continuation.resume(throwing: URLError(.timedOut))
        case .failed:
            continuation.resume(throwing: URLError(.networkConnectionLost))
        }
    }
}
