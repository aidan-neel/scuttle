import Foundation

public enum TransportRouteKind: String, Codable, Sendable, Equatable {
    case direct
    case relay
    case connecting
    case offline
}

public struct TransportTelemetry: Codable, Sendable, Equatable {
    public let route: TransportRouteKind
    public let baseURL: String?
    public let directURL: String?
    public let relayAvailable: Bool
    public let rttMs: Double?
    public let wsConnected: Bool
    public let reconnectAttempt: Int
    public let lastError: String?

    public init(
        route: TransportRouteKind,
        baseURL: String? = nil,
        directURL: String? = nil,
        relayAvailable: Bool = false,
        rttMs: Double? = nil,
        wsConnected: Bool = false,
        reconnectAttempt: Int = 0,
        lastError: String? = nil
    ) {
        self.route = route
        self.baseURL = baseURL
        self.directURL = directURL
        self.relayAvailable = relayAvailable
        self.rttMs = rttMs
        self.wsConnected = wsConnected
        self.reconnectAttempt = reconnectAttempt
        self.lastError = lastError
    }

    public func withSocketState(connected: Bool, reconnectAttempt: Int) -> TransportTelemetry {
        TransportTelemetry(
            route: route,
            baseURL: baseURL,
            directURL: directURL,
            relayAvailable: relayAvailable,
            rttMs: rttMs,
            wsConnected: connected,
            reconnectAttempt: reconnectAttempt,
            lastError: lastError
        )
    }
}

private struct ProbeOutcome: Sendable {
    let ok: Bool
    let route: TransportRouteKind
    let baseURL: String
    let rttMs: Double
    let error: String?
}

public actor TransportRacer {
    private let transport: any HTTPTransport
    private let directTimeoutSeconds: TimeInterval
    private let relayTimeoutSeconds: TimeInterval
    private let directPreferenceMs: Double
    private let negativeCacheTTL: Duration
    private let clock = ContinuousClock()
    private var directFailedAt: [String: ContinuousClock.Instant] = [:]

    public init(
        transport: any HTTPTransport = URLSessionHTTPTransport(),
        directTimeoutSeconds: TimeInterval = 0.45,
        relayTimeoutSeconds: TimeInterval = 2.5,
        directPreferenceMs: Double = 25,
        negativeCacheTTLSeconds: TimeInterval = 30
    ) {
        self.transport = transport
        self.directTimeoutSeconds = directTimeoutSeconds
        self.relayTimeoutSeconds = relayTimeoutSeconds
        self.directPreferenceMs = directPreferenceMs
        self.negativeCacheTTL = .seconds(negativeCacheTTLSeconds)
    }

    public func clearNegativeCache() {
        directFailedAt.removeAll()
    }

    public func race(
        environment: LinkedEnvironment,
        connectClient: ConnectClient?,
        sessionToken: String?,
        preferRelayFallback: Bool = false
    ) async -> TransportTelemetry {
        let directURL = (!preferRelayFallback ? environment.reachability : nil)
            .map(URLNormalization.cleanBase)
            .flatMap { $0.isEmpty ? nil : $0 }

        let relayAvailable =
            environment.isCustomDirect != true &&
            connectClient != nil &&
            sessionToken != nil &&
            (environment.relayConnected == true || environment.status == "online")

        let relayBaseURL = relayAvailable
            ? connectClient?.relayHTTPBaseURL(environmentId: environment.id)
            : nil

        if directURL == nil && relayBaseURL == nil {
            return TransportTelemetry(
                route: .offline,
                relayAvailable: false,
                lastError: "Environment is offline."
            )
        }

        if let directURL, relayBaseURL == nil {
            let direct = await probe(route: .direct, baseURL: directURL, token: nil, timeout: directTimeoutSeconds)
            return TransportTelemetry(
                route: direct.ok ? .direct : .offline,
                baseURL: direct.ok ? direct.baseURL : nil,
                directURL: directURL,
                relayAvailable: false,
                rttMs: direct.ok ? rounded(direct.rttMs) : nil,
                lastError: direct.ok ? nil : direct.error
            )
        }

        let cacheKey = directURL.map { "\(environment.id):\($0)" }
        let skipDirect: Bool = {
            guard let cacheKey, let failed = directFailedAt[cacheKey] else { return false }
            return (clock.now - failed) < negativeCacheTTL
        }()

        if (directURL == nil || skipDirect), let relayBaseURL {
            let relay = await probe(route: .relay, baseURL: relayBaseURL, token: sessionToken, timeout: relayTimeoutSeconds)
            return TransportTelemetry(
                route: relay.ok ? .relay : .offline,
                baseURL: relay.ok ? relay.baseURL : nil,
                directURL: directURL,
                relayAvailable: relayAvailable,
                rttMs: relay.ok ? rounded(relay.rttMs) : nil,
                lastError: relay.ok ? nil : relay.error
            )
        }

        guard let dURL = directURL, let rURL = relayBaseURL else {
            return TransportTelemetry(route: .offline)
        }

        let (winner, directFailed) = await raceDirectAndRelay(
            directURL: dURL,
            relayURL: rURL,
            token: sessionToken
        )

        if let cacheKey {
            if winner.route == .direct && winner.ok {
                directFailedAt.removeValue(forKey: cacheKey)
            } else if directFailed {
                directFailedAt[cacheKey] = clock.now
            }
        }

        return TransportTelemetry(
            route: winner.ok ? winner.route : .offline,
            baseURL: winner.ok ? winner.baseURL : nil,
            directURL: dURL,
            relayAvailable: relayAvailable,
            rttMs: winner.ok ? rounded(winner.rttMs) : nil,
            lastError: winner.ok ? nil : winner.error
        )
    }

    /// Happy-eyeballs first-winner race:
    /// - If direct succeeds first, immediately cancel relay and return direct (0ms wasted).
    /// - If relay succeeds first, give direct at most `directPreferenceMs` to finish before cancelling it.
    /// - If the first finisher fails, await the remaining leg.
    private func raceDirectAndRelay(
        directURL: String,
        relayURL: String,
        token: String?
    ) async -> (winner: ProbeOutcome, directFailed: Bool) {
        await withTaskGroup(of: ProbeOutcome?.self) { group in
            group.addTask { [self] in
                await self.probe(route: .direct, baseURL: directURL, token: nil, timeout: self.directTimeoutSeconds)
            }
            group.addTask { [self] in
                await self.probe(route: .relay, baseURL: relayURL, token: token, timeout: self.relayTimeoutSeconds)
            }

            guard let first = await group.next(), let firstOutcome = first else {
                return (ProbeOutcome(ok: false, route: .offline, baseURL: "", rttMs: 0, error: "Probe cancelled"), true)
            }

            if firstOutcome.route == .direct && firstOutcome.ok {
                group.cancelAll()
                return (firstOutcome, false)
            }

            if firstOutcome.route == .relay && firstOutcome.ok {
                let graceMs = UInt64(max(1, directPreferenceMs))
                group.addTask {
                    try? await Task.sleep(for: .milliseconds(graceMs))
                    return nil
                }
                if let next = await group.next() {
                    group.cancelAll()
                    if let directOutcome = next {
                        if directOutcome.ok {
                            return (directOutcome, false)
                        }
                        return (firstOutcome, true)
                    }
                    // Grace window expired before direct responded; prefer fast relay and negative-cache slow LAN.
                    return (firstOutcome, true)
                }
                group.cancelAll()
                return (firstOutcome, true)
            }

            // First finisher failed — wait for the other leg.
            let directAlreadyFailed = firstOutcome.route == .direct
            if let second = await group.next(), let secondOutcome = second {
                let directFailed = directAlreadyFailed || (secondOutcome.route == .direct && !secondOutcome.ok)
                if secondOutcome.ok {
                    return (secondOutcome, directFailed)
                }
                return (firstOutcome, directFailed)
            }

            return (firstOutcome, directAlreadyFailed)
        }
    }

    private func probe(
        route: TransportRouteKind,
        baseURL: String,
        token: String?,
        timeout: TimeInterval
    ) async -> ProbeOutcome {
        let clock = ContinuousClock()
        let started = clock.now
        guard let url = URL(string: "\(baseURL)/api/health") else {
            return ProbeOutcome(ok: false, route: route, baseURL: baseURL, rttMs: 0, error: "Invalid URL")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = timeout
        if route == .relay, let token {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        do {
            let res = try await transport.send(req)
            let elapsed = durationMs(clock.now - started)
            if (200..<300).contains(res.statusCode) {
                return ProbeOutcome(ok: true, route: route, baseURL: baseURL, rttMs: elapsed, error: nil)
            }
            return ProbeOutcome(ok: false, route: route, baseURL: baseURL, rttMs: elapsed, error: "HTTP \(res.statusCode)")
        } catch {
            let elapsed = durationMs(clock.now - started)
            return ProbeOutcome(ok: false, route: route, baseURL: baseURL, rttMs: elapsed, error: error.localizedDescription)
        }
    }

    private func durationMs(_ duration: Duration) -> Double {
        let components = duration.components
        return Double(components.seconds) * 1000.0 + Double(components.attoseconds) / 1e15
    }

    private func rounded(_ value: Double) -> Double {
        (max(0.1, value) * 10).rounded() / 10
    }
}
