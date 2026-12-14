import ScuttleCore
import SwiftUI

struct ThreadDraft: Equatable {
    var projectId: String?
    var branch: String?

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
    var badgeCount: Int = 0
    let goBack: () -> Void
    let manage: () -> Void
    let openSettings: () -> Void
    let startedEditing: () -> Void
    let created: (String, String) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var context = ThreadDraft()
    @State private var sendingPrompt: String?

    var body: some View {
        ScuttleScroll(anchorsToBottom: true) {
            if let sendingPrompt {
                VStack(alignment: .leading, spacing: 14) {
                    UserBubble(text: sendingPrompt)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                    StartingWorkLine()
                        .transition(.opacity)
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 16)
            } else {
                Color.clear
                    .frame(maxWidth: .infinity, minHeight: 360)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        #if os(iOS)
                        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                        #endif
                    }
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.86), value: sendingPrompt)
        .foregroundStyle(palette.fg)
        .safeAreaInset(edge: .top, spacing: 0) {
            CanvasBar(goBack: goBack, badgeCount: badgeCount, title: "New thread")
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerDock(
                store: store, context: $context, project: project, manage: manage,
                startedEditing: startedEditing, created: created, openSettings: openSettings,
                onOptimisticSend: { prompt in sendingPrompt = prompt })
        }
        .onChange(of: store.activeEnvironmentId) {
            context = ThreadDraft()
            sendingPrompt = nil
        }
    }

    private var workspace: WorkspaceSnapshot { store.activeWorkspace }
    private var project: Project? {
        workspace.localThreadProjects.first { $0.id == context.projectId } ?? prefs.project(in: workspace)
    }
}

struct CanvasBar: View {
    let goBack: () -> Void
    var badgeCount: Int = 0
    var title = "New thread"
    var bot: AgentItem?
    var newThread: (() -> Void)?
    var menu: (() -> Void)?

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 6) {
            Button(action: goBack) {
                HStack(spacing: 3) {
                    Image(systemName: "arrow.left")
                        .font(.system(size: 20, weight: .medium))
                    if badgeCount > 0 {
                        Text("\(badgeCount)")
                            .font(.caption2.bold().monospacedDigit())
                            .foregroundStyle(palette.onPrimary)
                            .padding(.horizontal, 5)
                            .frame(minWidth: 18, minHeight: 18)
                            .background(palette.primaryFill, in: Capsule())
                    }
                }
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel("Back")

            if let menu {
                Button(action: menu) {
                    HStack(spacing: 8) {
                        if let bot {
                            BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 28, mood: .idle)
                        }
                        Text(title)
                        Image(systemName: "chevron.down")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.fgSubtle)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressableStyle(pressedScale: 0.97))
                .accessibilityHint("Shows thread actions")
            } else {
                Text(title)
            }

            Spacer(minLength: 0)

            if let newThread {
                Button(action: newThread) {
                    Image(systemName: "square.and.pencil")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(palette.accentText)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel("New thread")
            }
        }
        .font(.headline)
        .lineLimit(1)
        .foregroundStyle(palette.fg)
        .padding(.horizontal, 6)
        .padding(.vertical, 3)
        .background(palette.canvas.ignoresSafeArea(edges: .top))
        .overlay(alignment: .bottom) { Hairline() }
    }
}
