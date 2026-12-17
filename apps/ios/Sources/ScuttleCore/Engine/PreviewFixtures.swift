import Foundation

public enum PreviewFixtures {
    @MainActor
    public static func makePopulatedStore() -> ScuttleStore {
        let store = ScuttleStore(cache: MemoryCache(), enableSockets: false)
        let baseNow = Date()
        let now = Formatting.iso8601String(from: baseNow)
        let fiveMinAgo = Formatting.iso8601String(from: baseNow.addingTimeInterval(-300))
        let hourAgo = Formatting.iso8601String(from: baseNow.addingTimeInterval(-3600))

        let user = CloudUser(
            id: "usr-aidan",
            login: "aidan",
            name: "Aidan",
            createdAt: "2026-01-01T00:00:00Z",
            provider: "github",
            email: "aidan@usescuttle.com",
            hasPassword: true
        )

        let macMini = LinkedEnvironment(
            id: "env-mini",
            name: "Mac mini",
            hostname: "mini.local",
            os: "darwin",
            arch: "arm64",
            scuttleVersion: "0.6.5",
            status: "online",
            localServer: "up",
            lastSeenAt: now,
            createdAt: "2026-11-01T00:00:00Z",
            reachability: "http://100.80.1.12:4310",
            relayConnected: true
        )

        let workstation = LinkedEnvironment(
            id: "env-pc",
            name: "Workstation",
            hostname: "desktop-win",
            os: "win32",
            arch: "x64",
            scuttleVersion: "0.6.5",
            status: "online",
            localServer: "up",
            lastSeenAt: now,
            createdAt: "2026-11-10T00:00:00Z",
            reachability: nil,
            relayConnected: true
        )

        let vps = LinkedEnvironment(
            id: "env-vps",
            name: "prod-eu-1",
            hostname: "vps.usescuttle.com",
            os: "linux",
            arch: "x64",
            scuttleVersion: "0.6.4",
            status: "offline",
            localServer: "down",
            lastSeenAt: hourAgo,
            createdAt: "2026-10-15T00:00:00Z",
            reachability: nil,
            relayConnected: false
        )

        let claudeModel = ModelSelection(providerId: "claude", providerKind: "claude", model: "Claude Opus 5.5", effort: "high")
        let codexModel = ModelSelection(providerId: "codex", providerKind: "codex", model: "GPT-6.3 Astra", effort: "high")

        let project = Project(
            id: "proj-scuttle",
            name: "scuttle",
            path: "/Users/aidan/scuttle",
            isGitRepo: true,
            defaultBranch: "main",
            createdAt: "2026-11-01T00:00:00Z",
            updatedAt: now
        )

        let adaThread = ThreadItem(
            id: "thread-ada",
            projectId: project.id,
            projectName: "scuttle",
            title: "Ada",
            runtime: "local",
            branch: "main",
            cwd: "/Users/aidan/scuttle",
            modelSelection: claudeModel,
            runtimeMode: "full-access",
            status: .running(startedAt: now, phase: "working"),
            pinnedAt: now,
            activeSummary: "I read syncRoutes.ts and the reconnect path in SyncSupervisor...",
            createdAt: fiveMinAgo,
            updatedAt: now
        )

        let checkoutThread = ThreadItem(
            id: "thread-checkout",
            projectId: project.id,
            projectName: "scuttle",
            title: "Fix the flaky checkout test in apps/server",
            branch: "fix/checkout-race",
            modelSelection: codexModel,
            status: .needsInput(approvalId: "appr-1"),
            createdAt: fiveMinAgo,
            updatedAt: now
        )

        let releaseThread = ThreadItem(
            id: "thread-release",
            projectId: project.id,
            projectName: "scuttle",
            title: "Draft the 0.7 release notes from recent PRs",
            branch: "main",
            modelSelection: claudeModel,
            status: .idle,
            createdAt: hourAgo,
            updatedAt: fiveMinAgo
        )

        let relayThread = ThreadItem(
            id: "thread-relay",
            projectId: project.id,
            projectName: "scuttle-connect",
            title: "Sub-millisecond relay frame multiplexing",
            branch: "feat/environment-relay",
            modelSelection: codexModel,
            status: .idle,
            createdAt: hourAgo,
            updatedAt: hourAgo
        )

        let adaBot = AgentItem(
            id: "bot-ada",
            name: "Ada",
            role: "Lead Engineer",
            purpose: "I read syncRoutes.ts and the reconnect path",
            threadId: adaThread.id,
            projectId: project.id,
            status: "working",
            avatar: BotAvatar(shape: "clover", color: "mint"),
            activeWorkers: 3,
            updatedAt: now
        )

        let atlasBot = AgentItem(
            id: "bot-atlas",
            name: "Atlas",
            role: "Release & QA",
            purpose: "Watching nightly checks on feat/mobile-app",
            threadId: releaseThread.id,
            projectId: project.id,
            status: "idle",
            avatar: BotAvatar(shape: "squircle", color: "sky"),
            activeWorkers: 0,
            updatedAt: fiveMinAgo
        )

        let providers = [
            ProviderSnapshot(
                id: "claude",
                kind: "claude",
                name: "Claude",
                models: [
                    ProviderModelInfo(
                        id: "claude-opus-5-5", label: "Claude Opus 5.5",
                        efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "high"),
                    ProviderModelInfo(id: "claude-fable-5-2", label: "Claude Fable 5.2"),
                ]
            ),
            ProviderSnapshot(
                id: "codex",
                kind: "codex",
                name: "Codex",
                models: [ProviderModelInfo(id: "gpt-6.3-astra", label: "GPT-6.3 Astra")]
            ),
            ProviderSnapshot(
                id: "antigravity",
                kind: "antigravity",
                name: "Antigravity",
                models: [ProviderModelInfo(id: "gemini-4-neon", label: "Gemini 4 Neon")]
            ),
            ProviderSnapshot(
                id: "opencode",
                kind: "opencode",
                name: "OpenCode",
                models: [ProviderModelInfo(id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash")]
            ),
            ProviderSnapshot(
                id: "muse",
                kind: "muse",
                name: "Muse Code",
                models: [ProviderModelInfo(id: "muse-ember-1.1", label: "Muse Ember 1.1")]
            ),
            ProviderSnapshot(
                id: "cursor",
                kind: "cursor",
                name: "Grok Build",
                models: [
                    ProviderModelInfo(id: "grok-4.7", label: "Grok 4.7"),
                    ProviderModelInfo(id: "grok-code-fast-1", label: "Grok Code Fast 1")
                ]
            ),
            ProviderSnapshot(
                id: "devin",
                kind: "devin",
                name: "Devin",
                models: [ProviderModelInfo(id: "swe", label: "SWE")]
            ),
            ProviderSnapshot(
                id: "mistral-vibe",
                kind: "mistral-vibe",
                name: "Mistral Vibe",
                models: [ProviderModelInfo(id: "devstral-2512", label: "Devstral 2")]
            ),
            ProviderSnapshot(
                id: "copilot",
                kind: "copilot",
                name: "GitHub Copilot",
                models: [ProviderModelInfo(id: "copilot-gpt", label: "Copilot GPT")]
            ),
        ]

        let live = [
            ThreadLive(
                threadId: adaThread.id,
                turnStartedAt: now,
                activity: LiveActivity(kind: "tool", phrase: "Waiting on 3 workers · 12s")
            ),
        ]

        let workspace = WorkspaceSnapshot(
            projects: [project],
            threads: [adaThread, checkoutThread, releaseThread, relayThread],
            providers: providers,
            agents: [adaBot, atlasBot],
            issues: [
                AgentIssue(id: "iss-1", agentId: adaBot.id, title: "RELA-1 · Per-device token bucket on sync routes", status: "in_progress", priority: "high", updatedAt: now),
                AgentIssue(id: "iss-2", agentId: adaBot.id, title: "RELA-2 · Jittered backoff in SyncSupervisor", status: "in_progress", priority: "medium", updatedAt: now),
                AgentIssue(id: "iss-3", agentId: adaBot.id, title: "RELA-3 · Burst test against real SQLite store", status: "open", priority: "medium", updatedAt: fiveMinAgo),
            ],
            live: live
        )

        let adaDetail = ThreadDetail(
            thread: adaThread,
            turns: [
                ThreadTurn(
                    id: "turn-1",
                    threadId: adaThread.id,
                    userMessage: "Clients hammer /api/sync after a reconnect. Add a per-device rate limit, and make sure it can't lock out the desktop app.",
                    assistantMessage: """
                    I read `syncRoutes.ts` and the reconnect path in `SyncSupervisor`. Every client retries on the same 250 ms timer, so 40 tabs coming back from sleep send about 160 requests a second to `/api/sync`.

                    I split it three ways:

                    - **RELA-1** adds a token bucket per device in `RateLimiter.ts` (burst 20, refill 5/s) and answers `429` with `Retry-After`.
                    - **RELA-2** gives `reconnect()` jittered backoff, so clients spread out instead of retrying together.
                    - **RELA-3** writes a burst test against the real SQLite store and a loopback reconnect test.

                    The desktop app reaches its server over `127.0.0.1`, so the limiter skips loopback callers and can't lock it out. I'll review each diff when the crew reports back.
                    """,
                    thinkingText: "Checking SyncSupervisor retry intervals and loopback exemptions before splitting work across workers.",
                    status: "completed",
                    startedAt: fiveMinAgo,
                    completedAt: now,
                    durationMs: 22_000,
                    modelSelection: claudeModel,
                    activities: [
                        ActivityItem(
                            id: "act-1", turnId: "turn-1", threadId: adaThread.id,
                            kind: "command", label: "RELA-1 · Per-device token bucket on sync routes",
                            activeLabel: "Running bun test apps/server/tests/http",
                            detail: "✓ refills 5 tokens a second [1.02ms]\n✓ answers 429 with Retry-After once the bucket is empty [0.88ms]\n✓ never limits loopback callers [0.12ms]",
                            status: "completed", startedAt: fiveMinAgo, durationMs: 1200
                        ),
                        ActivityItem(
                            id: "act-2", turnId: "turn-1", threadId: adaThread.id,
                            kind: "thinking", label: "RELA-2 · Jittered reconnect backoff",
                            activeLabel: "Thinking", status: "running", startedAt: now
                        ),
                    ],
                    approvals: [
                        PendingApproval(
                            id: "appr-demo",
                            threadId: adaThread.id,
                            turnId: "turn-1",
                            kind: "permission",
                            title: "Run relay stress benchmark",
                            description: "Execute 200 warmed-up requests against local SQLite store",
                            command: "bun test apps/server/tests/http/rateLimit.test.ts",
                            options: [
                                ApprovalOption(id: "allow", label: "Approve"),
                                ApprovalOption(id: "deny", label: "Deny"),
                            ],
                            status: "pending",
                            createdAt: now
                        ),
                    ]
                ),
            ]
        )

        let checkoutDetail = ThreadDetail(
            thread: checkoutThread,
            turns: [
                ThreadTurn(
                    id: "turn-checkout-1",
                    threadId: checkoutThread.id,
                    userMessage: "Fix the flaky checkout test in apps/server and verify it passes 20 times in a row.",
                    assistantMessage: "Found a race between the SQLite WAL checkpoint and the ephemeral temp dir cleanup. Patching `checkout.test.ts` now.",
                    thinkingText: "Inspecting SQLite WAL lock teardown ordering in checkout.test.ts.",
                    status: "running",
                    startedAt: Formatting.iso8601String(from: baseNow.addingTimeInterval(-14)),
                    modelSelection: codexModel,
                    activities: [
                        ActivityItem(
                            id: "act-c1", turnId: "turn-checkout-1", threadId: checkoutThread.id,
                            kind: "read", label: "Read checkout.test.ts",
                            activeLabel: "Reading checkout.test.ts",
                            status: "completed", startedAt: fiveMinAgo, durationMs: 320
                        ),
                        ActivityItem(
                            id: "act-c2", turnId: "turn-checkout-1", threadId: checkoutThread.id,
                            kind: "command", label: "bun test checkout.test.ts",
                            activeLabel: "Running bun test checkout.test.ts",
                            detail: "18/20 iterations passed...",
                            status: "running", startedAt: now
                        ),
                    ],
                    approvals: []
                ),
            ]
        )

        let workstationThread = ThreadItem(
            id: "thread-gpu-train",
            projectId: "proj-forge",
            projectName: "patch-forge",
            title: "Train v5 garment classifier on RTX 3060",
            branch: "main",
            modelSelection: ModelSelection(providerId: "antigravity", providerKind: "antigravity", model: "gemini-4-neon", effort: "high"),
            status: .running(startedAt: now, phase: "working"),
            createdAt: fiveMinAgo,
            updatedAt: now
        )
        let workstationBot = AgentItem(
            id: "bot-forge",
            name: "Forge Engineer",
            purpose: "Training fni_40in_95_pro12 on RTX 3060",
            lastSummary: "Full check suite passed (659 passed). Waiting on GPU.",
            threadId: workstationThread.id,
            projectId: "proj-forge",
            projectName: "patch-forge",
            status: "working",
            avatar: BotAvatar(shape: "hexagon", color: "violet"),
            updatedAt: now
        )
        let workstationWorkspace = WorkspaceSnapshot(
            projects: [
                Project(id: "proj-forge", name: "patch-forge", path: "C:\\Users\\aidan\\patch-forge", isGitRepo: true, defaultBranch: "main", createdAt: hourAgo, updatedAt: now)
            ],
            threads: [workstationThread, adaThread],
            providers: providers,
            agents: [workstationBot],
            live: []
        )

        store.auth = .signedIn(user: user, sessionToken: "preview-token", connectURL: ConnectClient.defaultBaseURL)
        store.environments = [macMini, workstation, vps]
        store.activeEnvironmentId = macMini.id
        store.connections = [
            macMini.id: EnvironmentConnectionState(
                environmentId: macMini.id,
                transport: TransportTelemetry(route: .direct, baseURL: macMini.reachability, directURL: macMini.reachability, relayAvailable: true, rttMs: 3.8, wsConnected: true),
                workspace: workspace,
                refreshing: false,
                activeThreads: 1,
                unreadApprovals: 1
            ),
            workstation.id: EnvironmentConnectionState(
                environmentId: workstation.id,
                transport: TransportTelemetry(route: .relay, baseURL: "https://api.usescuttle.com/v1/environments/env-pc/proxy", relayAvailable: true, rttMs: 11.4, wsConnected: true),
                workspace: workstationWorkspace,
                refreshing: false,
                activeThreads: 1,
                unreadApprovals: 0
            ),
            vps.id: EnvironmentConnectionState(
                environmentId: vps.id,
                transport: TransportTelemetry(route: .offline, relayAvailable: false),
                workspace: nil,
                refreshing: false,
                activeThreads: 0,
                unreadApprovals: 0
            ),
        ]
        store.threadDetails = [
            adaThread.id: ThreadDetailState(detail: adaDetail, loading: false, error: nil, streaming: nil),
            checkoutThread.id: ThreadDetailState(detail: checkoutDetail, loading: false, error: nil, streaming: nil),
        ]
        store.recordUIInteraction("env.switch", durationMs: 2.1)
        store.recordUIInteraction("thread.switch", durationMs: 3.4)
        store.recordUIInteraction("tab.switch", durationMs: 4.8)
        store.recordUIInteraction("cache.hydrate", durationMs: 1.2)
        return store
    }
}
