import Foundation
import Testing
@testable import ScuttleCore

@Suite("Frozen Mobile Performance Harness")
struct PerfBenchmarks {
    @Test("Frozen mobile lag workloads benchmark")
    @MainActor
    func frozenMobileWorkloads() async {
        let iterations = 7
        var inboxSamples: [Double] = []
        var deltaSamples: [Double] = []
        var streamMdSamples: [Double] = []
        var coldMdSamples: [Double] = []
        var wsPushSamples: [Double] = []

        let claude = ModelSelection(providerId: "claude", providerKind: "claude", model: "Claude Opus 5.5")
        let projects = (0..<8).map { i in
            Project(
                id: "proj-\(i)",
                name: "repo-\(i)",
                path: "/repo/repo-\(i)",
                isGitRepo: true,
                defaultBranch: "main",
                createdAt: "2026-12-01T00:00:00Z",
                updatedAt: "2026-12-12T00:00:00Z"
            )
        }
        let manyThreads = (0..<1000).map { i in
            ThreadItem(
                id: "t-\(i)",
                projectId: "proj-\(i % 8)",
                projectName: "repo-\(i % 8)",
                title: i % 17 == 0 ? "Fix checkout race condition #\(i)" : "Implement worker pipeline step \(i)",
                branch: i % 3 == 0 ? "feat/mobile-\(i % 20)" : "main",
                modelSelection: claude,
                status: i % 25 == 0 ? .running(startedAt: "2026-12-13T10:00:00Z", phase: "working") : (i % 33 == 0 ? .needsInput(approvalId: "appr-\(i)") : .idle),
                pinnedAt: i < 12 ? "2026-12-13T10:00:00Z" : nil,
                createdAt: "2026-12-10T10:00:00Z",
                updatedAt: String(format: "2026-12-13T%02d:%02d:%02dZ", (i / 60) % 24, i % 60, i % 60)
            )
        }
        let liveEntries = (0..<40).map { i in
            ThreadLive(
                threadId: "t-\(i * 25)",
                activity: LiveActivity(kind: "working", phrase: "Running checks · \(i)s")
            )
        }

        let streamChunks: [String] = (0..<120).map { i in
            if i % 15 == 0 {
                return "\n\n## Step \(i): Optimize `ScuttleStore` pipeline\n\nUpdated **RELA-\(i)** to cache `MarkdownBlock` nodes.\n\n```swift\nfunc step\(i)(_ n: Int) -> Int {\n    return n * 2 + \(i)\n}\n```\n"
            } else if i % 5 == 0 {
                return "\n- Checked **PERF-\(i)** latency on `InboxScreen.swift` with `LazyVStack`."
            } else {
                return " Streaming token \(i) with `inline_\(i)` and **bold_\(i)** prose."
            }
        }
        let largeDoc = (0..<80)
            .map { "## Section \($0)\n\nParagraph \($0) with `inline_\($0)` and **RELA-\($0)**.\n\n```swift\nlet v\($0) = \($0)\n```" }
            .joined(separator: "\n\n")

        let clock = ContinuousClock()

        for _ in 0..<iterations {
            let store = PreviewFixtures.makePopulatedStore()
            if var conn = store.connections["env-mini"] {
                conn.workspace = WorkspaceSnapshot(
                    projects: projects,
                    threads: manyThreads,
                    providers: store.activeWorkspace.providers,
                    agents: store.activeWorkspace.agents,
                    live: liveEntries
                )
                store.connections["env-mini"] = conn
            }

            // 1. Inbox filter/search/count loop (100 frames)
            let tInbox = clock.now
            var totalFound = 0
            for i in 0..<100 {
                if i == 50 {
                    store.applyEventToWorkspace(envId: "env-mini", event: .threadUpserted(manyThreads[i]))
                }
                let q = switch i {
                case 0..<20: "feat/mobile-\(i)"
                case 20..<60: "checkout race condition #\((i - 20) * 17)"
                default: "worker pipeline step \(i)"
                }
                totalFound += store.filteredThreads(query: q, filter: .all).count
                _ = store.filteredThreads(query: "", filter: .active).count
                _ = store.filteredThreads(query: "", filter: .needsInput).count
                _ = store.filteredThreads(query: "", filter: .pinned).count
            }
            inboxSamples.append(Self.ms(clock.now - tInbox))
            #expect(totalFound > 300)

            guard let turn = store.threadDetails["thread-ada"]?.detail?.turns.first else {
                Issue.record("Missing streaming fixture")
                return
            }
            let initial = turn.assistantMessage
            store.threadDetails["thread-ada"]?.detail?.turns[0] = ThreadTurn(
                id: turn.id, threadId: turn.threadId, userMessage: turn.userMessage,
                assistantMessage: initial, thinkingText: turn.thinkingText, status: "running",
                startedAt: turn.startedAt, modelSelection: turn.modelSelection)
            let tDelta = clock.now
            for b in 0..<200 {
                let batch = [
                    CoalescedTurnDelta(
                        threadId: "thread-ada",
                        turnId: "turn-1",
                        assistantDelta: "token-\(b) with `code` ",
                        thinkingDelta: b % 4 == 0 ? "plan \(b) " : ""
                    ),
                ]
                store.applyDeltaBatch(batch, durationMs: 0.2)
            }
            deltaSamples.append(Self.ms(clock.now - tDelta))

            let stream = store.threadDetails["thread-ada"]?.streaming
            let appended = (0..<200).map { "token-\($0) with `code` " }.joined()
            #expect(stream?.assistantText == initial + appended)
            #expect(stream?.turnId == "turn-1")

            // 3. Streaming markdown re-parse across 120 growing ticks
            MarkdownParser.clearCache()
            var acc = ""
            acc.reserveCapacity(16384)
            var blockTotal = 0
            let tStreamMd = clock.now
            for chunk in streamChunks {
                acc.append(chunk)
                blockTotal += MarkdownParser.parse(acc).count
            }
            streamMdSamples.append(Self.ms(clock.now - tStreamMd))
            #expect(blockTotal > 0)

            // 4. Cold 10KB markdown parse
            MarkdownParser.clearCache()
            let tColdMd = clock.now
            let parsed = MarkdownParser.parse(largeDoc)
            coldMdSamples.append(Self.ms(clock.now - tColdMd))
            #expect(parsed.count == 240)

            // 5. 50 live workspace push events on 1000-thread workspace
            let tWsPush = clock.now
            for i in 0..<50 {
                store.applyEventToWorkspace(
                    envId: "env-mini",
                    event: .threadLive(
                        ThreadLive(
                            threadId: "t-\((i * 25) % 1000)",
                            activity: LiveActivity(kind: "working", phrase: "Tick \(i)")
                        )
                    )
                )
            }
            wsPushSamples.append(Self.ms(clock.now - tWsPush))
        }

        let inboxMed = Self.median(inboxSamples)
        let deltaMed = Self.median(deltaSamples)
        let streamMdMed = Self.median(streamMdSamples)
        let coldMdMed = Self.median(coldMdSamples)
        let wsPushMed = Self.median(wsPushSamples)
        let totalScoreMs = inboxMed + deltaMed + streamMdMed + coldMdMed + wsPushMed

        #expect(inboxMed < 100)
        #expect(deltaMed < 30)
        #expect(streamMdMed < 30)
        #expect(coldMdMed < 5)
        #expect(wsPushMed < 30)

        print(
            String(
                format: "FROZEN_BENCH inbox_100=%.2fms (iqr=%.2f) delta_200=%.2fms (iqr=%.2f) md_stream_120=%.2fms (iqr=%.2f) md_cold_10kb=%.2fms (iqr=%.2f) ws_push_50=%.2fms (iqr=%.2f) total=%.2fms",
                inboxMed, Self.iqr(inboxSamples),
                deltaMed, Self.iqr(deltaSamples),
                streamMdMed, Self.iqr(streamMdSamples),
                coldMdMed, Self.iqr(coldMdSamples),
                wsPushMed, Self.iqr(wsPushSamples),
                totalScoreMs
            )
        )
    }

    private static func ms(_ d: Duration) -> Double {
        Double(d.components.seconds) * 1000.0 + Double(d.components.attoseconds) / 1e15
    }

    private static func median(_ values: [Double]) -> Double {
        let s = values.sorted()
        return s[s.count / 2]
    }

    private static func iqr(_ values: [Double]) -> Double {
        let s = values.sorted()
        guard s.count >= 4 else { return 0 }
        return s[(s.count * 3) / 4] - s[s.count / 4]
    }
}
