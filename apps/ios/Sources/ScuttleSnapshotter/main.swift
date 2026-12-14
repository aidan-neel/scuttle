#if os(macOS)
import AppKit
import ScuttleCore
import ScuttleUI
import SwiftUI

enum SnapshotError: Error, CustomStringConvertible {
    case renderFailed(String)
    case encodeFailed(String)

    var description: String {
        switch self {
        case .renderFailed(let name): "ImageRenderer produced no image for \(name)"
        case .encodeFailed(let name): "Could not encode \(name) as PNG"
        }
    }
}

@MainActor
enum SnapshotRenderer {
    private static let scale: CGFloat = 3

    static func renderAll(to directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let populated = codingStore()
        let daylight = codingStore()
        daylight.preferences.theme = .daylight
        let signedOut = ScuttleStore(cache: MemoryCache(), enableSockets: false)
        signedOut.auth = .signedOut

        let shots: [(name: String, store: ScuttleStore, scene: ScuttleSnapshotScene)] = [
            ("01-drawer.png", populated, .drawer),
            ("02-draft.png", populated, .draft),
            ("03-thread.png", populated, .thread(threadId: "sync")),
            ("04-environments.png", populated, .environments),
            ("05-settings.png", populated, .settings),
            ("06-thread-daylight.png", daylight, .thread(threadId: "sync")),
            ("07-login.png", signedOut, .login),
        ]

        var timings: [String] = []
        var total = 0.0
        for shot in shots {
            let url = directory.appendingPathComponent(shot.name)
            let elapsed = try render(ScuttleSnapshotView(store: shot.store, scene: shot.scene), named: shot.name, to: url)
            let key = shot.name.dropFirst(3).dropLast(4)
            timings.append("\(key)=\(String(format: "%.2f", elapsed))ms")
            total += elapsed
            print("wrote \(url.path)")
        }
        print("UI_RENDER_BENCH \(timings.joined(separator: " ")) total=\(String(format: "%.2f", total))ms")
    }

    private static func codingStore() -> ScuttleStore {
        let store = PreviewFixtures.makePopulatedStore()
        let workspace = store.activeWorkspace
        guard let env = store.activeEnvironmentId, let project = workspace.projects.first,
            var state = store.threadDetails.values.first
        else { return store }
        let now = ISO8601DateFormatter().string(from: Date())
        let model = ModelSelection(
            providerId: "claude", providerKind: "claude", model: "claude-opus-5-5", effort: "high")
        let thread = ThreadItem(
            id: "sync", projectId: project.id, projectName: project.name, title: "Rate limit sync requests",
            branch: "fix/sync-burst", modelSelection: model, status: .needsInput(approvalId: "test"),
            pinnedAt: now, createdAt: now, updatedAt: now)
        let active = ThreadItem(
            id: "index", projectId: project.id, projectName: project.name,
            title: "Speed up workspace indexing", branch: "perf/index", modelSelection: model,
            status: .running(startedAt: now, phase: "working"), createdAt: now, updatedAt: now)

        func tool(_ kind: String, _ label: String, _ detail: String?, _ ms: Double?) -> ActivityItem {
            ActivityItem(
                id: label, turnId: "first", threadId: thread.id, kind: kind, label: label,
                activeLabel: label, detail: detail, status: ms == nil ? "running" : "completed", startedAt: now,
                durationMs: ms)
        }
        let files = ["syncRoutes.ts", "SyncSupervisor.ts", "rateLimit.ts", "sync.test.ts"]
        let activities =
            files.map { tool("read", $0, nil, 100) } + [
                tool(
                    "file", "rateLimit.ts",
                    String(repeating: "+ refill()\n", count: 42) + String(repeating: "- retry()\n", count: 12), 850),
                tool("command", "bun test rateLimit", "6 tests passed", 1200),
                tool("tool", "Worker 1 · Limit requests", nil, 1000),
                tool("tool", "Worker 2 · Backoff", nil, 1100),
                tool("tool", "Worker 3 · Burst tests", nil, nil),
            ]
        let approval = PendingApproval(
            id: "test", threadId: thread.id, turnId: "first", title: "Run command?",
            command: "bun test apps/server/tests/http/rateLimit.test.ts",
            options: [ApprovalOption(id: "deny", label: "Deny"), ApprovalOption(id: "allow", label: "Approve")],
            createdAt: now)
        let turn = ThreadTurn(
            id: "first", threadId: thread.id,
            userMessage: "Rate limit /api/sync after reconnects without locking out the desktop app.",
            assistantMessage:
                "Every client retries on the same 250 ms timer. I added a per-device limit in `rateLimit.ts` and left loopback requests alone so the desktop app can still sync.\n\nThe unit tests pass. I’ll run the full burst test next.",
            status: "running", startedAt: now, modelSelection: model, activities: activities, approvals: [approval])
        state.detail = ThreadDetail(thread: thread, turns: [turn])
        store.threadDetails[thread.id] = state
        store.connections[env]?.workspace = WorkspaceSnapshot(
            projects: workspace.projects,
            threads: [thread, active] + workspace.threads, providers: workspace.providers, agents: workspace.agents)
        return store
    }

    static func renderAppIcon(to url: URL) throws {
        let icon = ZStack {
            LinearGradient(
                colors: [Color(red: 0.165, green: 0.165, blue: 0.180), Color(red: 0.071, green: 0.071, blue: 0.078)],
                startPoint: .top,
                endPoint: .bottom
            )
            ScuttleMarkView(size: 700, color: Color(red: 0.941, green: 0.941, blue: 0.941))
        }
        .frame(width: 1024, height: 1024)

        let renderer = ImageRenderer(content: icon)
        renderer.scale = 1
        renderer.isOpaque = true
        renderer.proposedSize = ProposedViewSize(width: 1024, height: 1024)

        guard let image = renderer.cgImage else { throw SnapshotError.renderFailed("AppIcon.png") }
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
            throw SnapshotError.encodeFailed("AppIcon.png")
        }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try png.write(to: url, options: .atomic)
        print("wrote \(url.path)")
    }

    private static func render(_ view: ScuttleSnapshotView, named name: String, to url: URL) throws -> Double {
        let start = ContinuousClock.now
        let renderer = ImageRenderer(content: view)
        renderer.scale = scale
        renderer.proposedSize = ProposedViewSize(ScuttleSnapshotView.canvasSize)

        guard let image = renderer.cgImage else { throw SnapshotError.renderFailed(name) }
        let elapsed = start.duration(to: .now).components
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
            throw SnapshotError.encodeFailed(name)
        }
        try png.write(to: url, options: .atomic)
        return Double(elapsed.seconds) * 1_000 + Double(elapsed.attoseconds) / 1e15
    }
}

let arguments = CommandLine.arguments
guard arguments.count > 1 else {
    FileHandle.standardError.write(
        Data("usage: ScuttleSnapshotter <output-directory> | --app-icon <output-png>\n".utf8))
    exit(64)
}

do {
    try MainActor.assumeIsolated {
        if arguments[1] == "--app-icon", arguments.count > 2 {
            try SnapshotRenderer.renderAppIcon(to: URL(fileURLWithPath: arguments[2]))
        } else {
            let outputDirectory = URL(fileURLWithPath: arguments[1], isDirectory: true)
            try SnapshotRenderer.renderAll(to: outputDirectory)
        }
    }
} catch {
    FileHandle.standardError.write(Data("snapshot failed: \(error)\n".utf8))
    exit(1)
}
#else
print("ScuttleSnapshotter renders with AppKit and only runs on macOS.")
#endif
