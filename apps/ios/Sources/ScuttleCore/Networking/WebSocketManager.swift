import Foundation

public actor WebSocketManager {
    public typealias URLResolver = @Sendable () async -> URL?
    public typealias EventHandler = @Sendable (String, ServerPushEvent) async -> Void
    public typealias StatusHandler = @Sendable (String, Bool, Int) async -> Void

    private struct ConnectionEntry {
        let environmentId: String
        var resolver: URLResolver
        var task: Task<Void, Never>?
        var connected: Bool = false
        var lastTouched: Date = Date()
    }

    private let maxWarmSockets: Int
    private let session: URLSession
    private let onEvent: EventHandler
    private let onStatus: StatusHandler
    private var entries: [String: ConnectionEntry] = [:]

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
            if existing.task != nil { return }
        } else {
            evictIfNeeded(keeping: environmentId)
        }

        var entry = entries[environmentId] ?? ConnectionEntry(environmentId: environmentId, resolver: resolveURL)
        entry.lastTouched = Date()
        entry.task = Task { [weak self] in
            await self?.runLoop(environmentId: environmentId)
        }
        entries[environmentId] = entry
    }

    public func disconnect(environmentId: String) {
        guard let entry = entries.removeValue(forKey: environmentId) else { return }
        entry.task?.cancel()
        if entry.connected {
            let statusHandler = onStatus
            Task { await statusHandler(environmentId, false, 0) }
        }
    }

    public func disconnectAll() {
        let ids = Array(entries.keys)
        for id in ids {
            disconnect(environmentId: id)
        }
    }

    public func activeCount() -> Int {
        entries.values.filter(\.connected).count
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

    private func runLoop(environmentId: String) async {
        var attempt = 0
        while !Task.isCancelled {
            guard let resolver = entries[environmentId]?.resolver else { return }
            guard let url = await resolver() else {
                attempt += 1
                await onStatus(environmentId, false, attempt)
                await backoff(attempt: attempt)
                continue
            }

            let socket = session.webSocketTask(with: url)
            socket.resume()

            attempt = 0
            setConnected(environmentId, true)
            await onStatus(environmentId, true, 0)

            let pingTask = Task {
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(25))
                    if Task.isCancelled { break }
                    let ping = #"{"kind":"ping","id":"\#(UUID().uuidString)"}"#
                    try? await socket.send(.string(ping))
                }
            }

            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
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
                // Socket closed or errored; reconnect with jittered backoff.
            }

            pingTask.cancel()
            socket.cancel(with: .goingAway, reason: nil)
            setConnected(environmentId, false)

            if Task.isCancelled { break }
            attempt += 1
            await onStatus(environmentId, false, attempt)
            await backoff(attempt: attempt)
        }
    }

    private func setConnected(_ environmentId: String, _ connected: Bool) {
        entries[environmentId]?.connected = connected
    }

    private func backoff(attempt: Int) async {
        let exponent = min(attempt - 1, 4)
        let baseMs = min(8000, 400 * (1 << exponent))
        let jitter = Int.random(in: 0..<180)
        try? await Task.sleep(for: .milliseconds(baseMs + jitter))
    }
}
