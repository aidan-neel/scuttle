import CryptoKit
import Foundation
import Network
import Testing
@testable import ScuttleCore

private final class LoopbackHTTPWSServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "scuttle.test.loopback")
    private let delayMs: Int
    private var connections: [NWConnection] = []
    private(set) var port: UInt16 = 0

    init(delayMs: Int = 0) throws {
        self.delayMs = delayMs
        self.listener = try NWListener(using: .tcp, on: .any)
    }

    func start() async throws -> UInt16 {
        try await withCheckedThrowingContinuation { cont in
            let resumed = LockedFlag()
            listener.stateUpdateHandler = { [weak self] state in
                guard let self else { return }
                switch state {
                case .ready:
                    let bound = self.listener.port?.rawValue ?? 0
                    self.port = bound
                    if resumed.markOnce() { cont.resume(returning: bound) }
                case .failed(let error):
                    if resumed.markOnce() { cont.resume(throwing: error) }
                default:
                    break
                }
            }
            listener.newConnectionHandler = { [weak self] conn in
                self?.handle(conn)
            }
            listener.start(queue: queue)
        }
    }

    func stop() {
        listener.cancel()
        queue.sync {
            for conn in connections { conn.cancel() }
            connections.removeAll()
        }
    }

    private func handle(_ conn: NWConnection) {
        connections.append(conn)
        conn.start(queue: queue)
        readRequest(conn, buffer: Data())
    }

    private func readRequest(_ conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] chunk, _, isComplete, _ in
            guard let self else { return }
            var acc = buffer
            if let chunk { acc.append(chunk) }
            if let headerEnd = acc.range(of: Data("\r\n\r\n".utf8)) {
                let headerText = String(decoding: acc[..<headerEnd.lowerBound], as: UTF8.self)
                let lines = headerText.components(separatedBy: "\r\n")
                let firstLine = lines.first?.components(separatedBy: " ") ?? []
                let path = firstLine.count > 1 ? firstLine[1] : "/"
                var headers: [String: String] = [:]
                for line in lines.dropFirst() {
                    if let sep = line.firstIndex(of: ":") {
                        let key = line[..<sep].trimmingCharacters(in: .whitespaces).lowercased()
                        let val = line[line.index(after: sep)...].trimmingCharacters(in: .whitespaces)
                        headers[key] = val
                    }
                }
                let isUpgrade = headers["upgrade"]?.lowercased() == "websocket"
                let wsKey = headers["sec-websocket-key"]
                let reply: @Sendable () -> Void = {
                    if isUpgrade, let wsKey {
                        self.handleWebSocket(conn, key: wsKey)
                    } else {
                        self.handleHTTP(conn, path: path)
                    }
                }
                if self.delayMs > 0 {
                    self.queue.asyncAfter(deadline: .now() + .milliseconds(self.delayMs), execute: reply)
                } else {
                    reply()
                }
                return
            }
            if !isComplete {
                self.readRequest(conn, buffer: acc)
            }
        }
    }

    private func handleHTTP(_ conn: NWConnection, path: String) {
        let body: String
        if path.contains("/api/health") {
            body = #"{"status":"ok"}"#
        } else if path.contains("/ws-ticket") {
            body = #"{"ticket":"tkt_live_123","expiresAt":"2099-01-01T00:00:00Z"}"#
        } else if path.contains("/api/workspace") {
            body = #"{"projects":[{"id":"p1","name":"scuttle","path":"/repo/scuttle","isGitRepo":true,"defaultBranch":"main","createdAt":"2026-12-12T00:00:00Z","updatedAt":"2026-12-12T00:00:00Z"}],"threads":[{"id":"th-1","projectId":"p1","projectName":"scuttle","title":"Live Relay Check","runtime":"local","branch":"main","cwd":"/repo/scuttle","modelSelection":{"providerId":"claude","providerKind":"claude","model":"Claude Opus 5.5"},"runtimeMode":"auto","interactionMode":"default","status":{"kind":"idle"},"createdAt":"2026-12-12T00:00:00Z","updatedAt":"2026-12-12T00:01:00Z"}],"providers":[],"agents":[]}"#
        } else if path.contains("/v1/environments") {
            body = #"{"environments":[]}"#
        } else {
            body = #"{"ok":true}"#
        }

        let bodyData = Data(body.utf8)
        let response = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(bodyData.count)\r\nConnection: close\r\n\r\n"
        var payload = Data(response.utf8)
        payload.append(bodyData)
        conn.send(content: payload, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in })
    }

    private func handleWebSocket(_ conn: NWConnection, key: String) {
        let acceptSeed = key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        let digest = Insecure.SHA1.hash(data: Data(acceptSeed.utf8))
        let accept = Data(digest).base64EncodedString()
        let handshake = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"

        let deltaJSON = #"{"kind":"turn.delta","threadId":"th-1","turnId":"turn-live","channel":"assistant","delta":"Relay live <30ms"}"#
        let frame = Self.makeTextFrame(deltaJSON)

        var payload = Data(handshake.utf8)
        payload.append(frame)
        conn.send(content: payload, completion: .contentProcessed { _ in })
    }

    private static func makeTextFrame(_ text: String) -> Data {
        let bytes = Array(text.utf8)
        var frame = Data([0x81])
        if bytes.count < 126 {
            frame.append(UInt8(bytes.count))
        } else {
            frame.append(126)
            frame.append(UInt8((bytes.count >> 8) & 0xFF))
            frame.append(UInt8(bytes.count & 0xFF))
        }
        frame.append(contentsOf: bytes)
        return frame
    }
}

private final class LockedFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false
    func markOnce() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if done { return false }
        done = true
        return true
    }
}

@Suite("Live Loopback TCP & WebSocket Relay E2E")
struct LiveLoopbackTests {
    @Test("Real URLSession HTTP + TransportRacer + WebSocketManager stream live deltas under 30ms")
    func liveLoopbackRelayAndWebSocket() async throws {
        let directServer = try LoopbackHTTPWSServer(delayMs: 0)
        let relayServer = try LoopbackHTTPWSServer(delayMs: 200)
        let directPort = try await directServer.start()
        let relayPort = try await relayServer.start()
        defer {
            directServer.stop()
            relayServer.stop()
        }

        let config = URLSessionConfiguration.ephemeral
        let session = URLSession(configuration: config)
        let transport = URLSessionHTTPTransport(session: session)
        let connect = ConnectClient(baseURL: "http://127.0.0.1:\(relayPort)", transport: transport)
        let racer = TransportRacer(transport: transport, directPreferenceMs: 25)

        // Warm URLSession daemon once (process cold-start IPC is one-time per app launch)
        _ = try? await transport.send(URLRequest(url: URL(string: "http://127.0.0.1:\(directPort)/api/health")!))

        let env = LinkedEnvironment(
            id: "env-mini",
            name: "Mac mini",
            hostname: "mini.local",
            os: "darwin",
            arch: "arm64",
            scuttleVersion: "0.6.5",
            status: "online",
            localServer: "up",
            createdAt: "2026-12-12T00:00:00Z",
            reachability: "http://127.0.0.1:\(directPort)",
            relayConnected: true
        )

        let clock = ContinuousClock()
        let tRace = clock.now
        let route = await racer.race(environment: env, connectClient: connect, sessionToken: "tok_live")
        let raceMs = Self.ms(clock.now - tRace)
        #expect(route.route == .direct)
        #expect(route.baseURL == "http://127.0.0.1:\(directPort)")
        #expect(raceMs < 30.0)

        let baseURL = try #require(route.baseURL)
        let envClient = EnvironmentClient(baseURL: baseURL, authToken: nil, transport: transport)
        var workspaceSamples: [Double] = []
        for _ in 0..<20 {
            let tWorkspace = clock.now
            let snapshot = try await envClient.getWorkspace()
            workspaceSamples.append(Self.ms(clock.now - tWorkspace))
            #expect(snapshot.threads.first?.title == "Live Relay Check")
        }
        workspaceSamples.sort()
        let workspaceP50 = workspaceSamples[workspaceSamples.count / 2]
        let workspaceP95 = workspaceSamples[Int(Double(workspaceSamples.count - 1) * 0.95)]
        #expect(workspaceP50 < 30.0)
        #expect(workspaceP95 < 30.0)

        let ticket = try await connect.createWsTicket(token: "tok_live", environmentId: env.id)
        #expect(ticket.ticket == "tkt_live_123")

        actor EventBox {
            var delta: String?
            var cont: CheckedContinuation<String, Never>?
            func put(_ text: String) {
                if let cont {
                    self.cont = nil
                    cont.resume(returning: text)
                } else {
                    delta = text
                }
            }
            func wait() async -> String {
                if let delta { return delta }
                return await withCheckedContinuation { cont = $0 }
            }
        }
        let box = EventBox()
        let ws = WebSocketManager(
            session: session,
            onEvent: { _, event in
                if case .turnDelta(let d) = event {
                    await box.put(d.delta)
                }
            },
            onStatus: { _, _, _ in }
        )
        let tWS = clock.now
        await ws.ensureConnected(environmentId: env.id) {
            URL(string: "ws://127.0.0.1:\(directPort)/ws")
        }
        let received = await box.wait()
        let wsMs = Self.ms(clock.now - tWS)
        await ws.disconnectAll()

        #expect(received == "Relay live <30ms")
        #expect(wsMs < 30.0)
        print(String(format: "LIVE_BENCH direct_race=%.2fms workspace_http_p50=%.2fms workspace_http_p95=%.2fms ws_first_delta=%.2fms", raceMs, workspaceP50, workspaceP95, wsMs))
    }

    @Test("WebSocketManager reconnect replaces a stuck task without stale disconnects")
    func webSocketReconnectReplacesStuckTask() async throws {
        let server = try LoopbackHTTPWSServer(delayMs: 0)
        let port = try await server.start()
        defer { server.stop() }

        let session = URLSession(configuration: .ephemeral)
        actor StatusLog {
            var values: [(connected: Bool, attempt: Int)] = []
            func add(_ connected: Bool, _ attempt: Int) { values.append((connected, attempt)) }
            func snapshot() -> [(connected: Bool, attempt: Int)] { values }
        }
        actor EventLog {
            var count = 0
            func increment() { count += 1 }
            func value() -> Int { count }
        }
        let statuses = StatusLog()
        let events = EventLog()
        let ws = WebSocketManager(
            session: session,
            onEvent: { _, _ in await events.increment() },
            onStatus: { _, connected, attempt in await statuses.add(connected, attempt) }
        )
        let healthyURL = URL(string: "ws://127.0.0.1:\(port)/ws")
        let stuckResolver: WebSocketManager.URLResolver = {
            try? await Task.sleep(for: .seconds(30))
            return nil
        }
        await ws.ensureConnected(environmentId: "env", resolveURL: stuckResolver)
        let firstGenerationValue = await ws.connectionGeneration(for: "env")
        let firstGeneration = try #require(firstGenerationValue)

        await ws.reconnect(environmentId: "env") { healthyURL }
        let secondGenerationValue = await ws.connectionGeneration(for: "env")
        let secondGeneration = try #require(secondGenerationValue)
        #expect(secondGeneration > firstGeneration)

        let received = await eventually {
            await events.value() >= 1
        }
        #expect(received)
        let connectedAfterReceive = await ws.isSocketConnected(for: "env")
        #expect(connectedAfterReceive)
        try await Task.sleep(for: .milliseconds(80))
        let generationAfterWait = await ws.connectionGeneration(for: "env")
        let connectedAfterWait = await ws.isSocketConnected(for: "env")
        #expect(generationAfterWait == secondGeneration)
        #expect(connectedAfterWait)
        let log = await statuses.snapshot()
        #expect(log.last?.connected == true)
        await ws.disconnectAll()
    }

    private static func ms(_ duration: Duration) -> Double {
        Double(duration.components.seconds) * 1000.0 + Double(duration.components.attoseconds) / 1e15
    }
}

private func eventually(timeout: Duration = .seconds(3), _ condition: @escaping () async -> Bool) async -> Bool {
    let clock = ContinuousClock()
    let deadline = clock.now + timeout
    while clock.now < deadline {
        if await condition() { return true }
        try? await Task.sleep(for: .milliseconds(10))
    }
    return await condition()
}
