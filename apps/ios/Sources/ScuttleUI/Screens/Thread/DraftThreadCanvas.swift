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
        ScuttleGlassGroup(spacing: 10) {
            HStack(spacing: 10) {
                Button(action: goBack) {
                    HStack(spacing: 5) {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 15.5, weight: .semibold))
                        if badgeCount > 0 {
                            Text("\(badgeCount)")
                                .font(.system(size: 11.5, weight: .bold).monospacedDigit())
                                .foregroundStyle(palette.canvas)
                                .padding(.horizontal, 5.5)
                                .frame(minWidth: 19, minHeight: 19)
                                .background(palette.fg, in: Capsule())
                        }
                    }
                    .padding(.horizontal, badgeCount > 0 ? 10 : 0)
                    .frame(minWidth: 38, minHeight: 38)
                    .liquidGlass(in: Capsule())
                    .contentShape(Rectangle().inset(by: -4))
                }
                .buttonStyle(LiquidGlassPressStyle())
                .accessibilityLabel("Back")

                Spacer(minLength: 0)

                centerPill

                Spacer(minLength: 0)

                if let newThread {
                    Button(action: newThread) {
                        Image(systemName: "square.and.pencil")
                            .font(.system(size: 15.5, weight: .semibold))
                            .frame(width: 38, height: 38)
                            .liquidGlass(in: Circle())
                            .contentShape(Rectangle().inset(by: -4))
                    }
                    .buttonStyle(LiquidGlassPressStyle())
                    .accessibilityLabel("New thread")
                } else {
                    Color.clear.frame(width: 38, height: 38)
                }
            }
        }
        .lineLimit(1)
        .foregroundStyle(palette.fg)
        .buttonStyle(.plain)
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .background {
            LinearGradient(
                colors: [palette.canvas, palette.canvas.opacity(0.85), .clear],
                startPoint: .top, endPoint: .bottom
            )
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
        }
    }

    @ViewBuilder private var centerPill: some View {
        let content = HStack(spacing: 7) {
            if let bot {
                BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 22, mood: .idle)
                Text(bot.name)
                    .font(.system(size: 15.5, weight: .semibold))
            } else {
                Text(title)
                    .font(.system(size: 15.5, weight: .semibold))
            }
            if menu != nil {
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(palette.fgMuted)
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 38)
        .liquidGlass(in: Capsule(), interactive: menu != nil)

        if let menu {
            Button(action: menu) { content }
                .buttonStyle(LiquidGlassPressStyle(scale: 0.96))
                .accessibilityHint("Shows thread actions")
        } else {
            content
        }
    }
}
