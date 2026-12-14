import ScuttleCore
import SwiftUI

struct ThreadDraft: Equatable {
    var projectId: String?
    var branch: String?
    var mode: ComposerMode?
    var starter: Starter?

    struct Starter: Equatable {
        let id = UUID()
        let text: String
    }

    static func title(_ prompt: String) -> String {
        let first = prompt.trimmingCharacters(in: .whitespacesAndNewlines).prefix { !$0.isNewline }
        let line = String(first).trimmingCharacters(in: .whitespaces)
        guard line.count > 60 else { return line }
        let prefix = line.prefix(61)
        let end = prefix.lastIndex(where: \.isWhitespace) ?? prefix.index(before: prefix.endIndex)
        return String(prefix[..<end]).trimmingCharacters(in: .whitespaces)
    }
}

struct DraftThreadCanvas: View {
    let store: ScuttleStore
    let openDrawer: () -> Void
    let manage: () -> Void
    let openSettings: () -> Void
    let startedEditing: () -> Void
    let created: (String, String) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var context = ThreadDraft()
    @ScaledMetric(relativeTo: .largeTitle) private var display = 28.0

    var body: some View {
        ScuttleScroll(anchorsToBottom: true) {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 10) {
                    ScuttleMarkView(size: 36)
                    Text("What should we work on?").font(.system(size: display, weight: .semibold))
                    contextLine.font(.subheadline).foregroundStyle(palette.fgMuted)
                }
                .padding(.horizontal, 12)
                VStack(spacing: 0) {
                    let failed = workspace.threads.filter {
                        if case .error = $0.status { return $0.projectId == project?.id }
                        return false
                    }.max { $0.updatedAt < $1.updatedAt }
                    starter(
                        "xmark.circle", "Investigate failing checks", failed?.title ?? "Find the first failing test",
                        "Investigate the failing checks in \(failed?.title ?? project?.name ?? "this project").",
                        tint: palette.danger)
                    starter(
                        "arrow.triangle.branch", "Review the current diff", diffLabel.prefix(1).uppercased() + diffLabel.dropFirst(),
                        "Review the changes on \(branch) \(diffLabel).")
                    starter(
                        "list.bullet", "Plan a change before writing code", "Outline the steps and trade-offs",
                        "Plan a change before writing code", plan: true)
                }
            }
            .padding(.horizontal, 8).padding(.bottom, 24)
        }
        .foregroundStyle(palette.fg)
        .safeAreaInset(edge: .top, spacing: 0) { CanvasBar(openDrawer: openDrawer) }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerDock(
                store: store, context: $context, project: project, manage: manage, startedEditing: startedEditing,
                created: created, openSettings: openSettings)
        }
        .onChange(of: store.activeEnvironmentId) { context = ThreadDraft() }
    }

    private var workspace: WorkspaceSnapshot { store.activeWorkspace }
    private var project: Project? {
        workspace.localThreadProjects.first { $0.id == context.projectId } ?? prefs.project(in: workspace)
    }
    private var branch: String { context.branch ?? project?.defaultBranch ?? "main" }
    private var diffLabel: String {
        guard let base = project?.defaultBranch, branch != base else { return "in the working tree" }
        return "against \(base)"
    }

    private var contextLine: Text {
        let machine = store.activeEnvironment.map(prefs.name) ?? "your machine"
        let name = project?.name ?? "a project"
        return Text(
            "Runs on \(Text(machine).bold()) in \(Text(name).monospaced()), branched from \(Text(branch).monospaced())."
        )
    }

    private func starter(
        _ icon: String, _ title: String, _ detail: String, _ prompt: String,
        tint: Color? = nil, plan: Bool = false
    ) -> some View {
        Button {
            if plan { context.mode = .plan }
            context.starter = .init(text: prompt)
        } label: {
            HStack(spacing: 10) {
                Image(systemName: icon).foregroundStyle(tint ?? palette.fgMuted).frame(width: 18)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.medium))
                    Text(detail).font(.caption).foregroundStyle(palette.fgSubtle).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 10).padding(.horizontal, 12)
        }
        .buttonStyle(RowButtonStyle()).clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

struct CanvasBar: View {
    let openDrawer: () -> Void
    var title = "New thread"
    var subtitle: Text?
    var online = false
    var newThread: (() -> Void)?
    var menu: (() -> Void)?

    @Environment(\.palette) private var palette
    @ScaledMetric(relativeTo: .headline) private var size = 16.0

    var body: some View {
        HStack(spacing: 8) {
            Button(action: openDrawer) {
                VStack(alignment: .leading, spacing: 5) {
                    Capsule().frame(width: 17, height: 2)
                    Capsule().frame(width: 12, height: 2)
                }
                .frame(width: 40, height: 40).liquidGlass(in: Circle()).frame(width: 44, height: 44)
            }.accessibilityLabel("Open threads")
            if let menu {
                Button(action: menu) {
                    VStack(spacing: 2) {
                        HStack(spacing: 4) {
                            Text(title).font(.system(size: size, weight: .semibold))
                            Image(systemName: "chevron.down")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(palette.fgSubtle)
                        }
                        if let subtitle {
                            HStack(spacing: 5) {
                                OnlineDot(online: online)
                                subtitle.font(.caption).foregroundStyle(palette.fgSubtle)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                }
                .accessibilityHint("Shows thread actions")
                if let newThread {
                    GlassIconButton(systemImage: "square.and.pencil", accessibilityLabel: "New thread", action: newThread)
                } else {
                    GlassIconButton(systemImage: "ellipsis", accessibilityLabel: "Thread actions", action: menu)
                }
            } else {
                Text(title).font(.system(size: size, weight: .semibold)).frame(maxWidth: .infinity)
                Color.clear.frame(width: 44, height: 44)
            }
        }
        .lineLimit(1).foregroundStyle(palette.fg).buttonStyle(.plain)
        .padding(.horizontal, 14).frame(minHeight: 52)
        .background(palette.canvas)
        .overlay(alignment: .bottom) {
            let height: CGFloat = palette.isDark ? 24 : 14
            let canvas = palette.canvas
            LinearGradient(
                colors: palette.isDark ? [canvas, .clear] : [canvas.opacity(0.85), canvas.opacity(0.35), .clear],
                startPoint: .top, endPoint: .bottom)
                .frame(height: height).offset(y: height).allowsHitTesting(false)
        }
    }
}
