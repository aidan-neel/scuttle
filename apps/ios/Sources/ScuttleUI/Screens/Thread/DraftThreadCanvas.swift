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
        ScuttleGlassGroup(spacing: 8) {
            HStack(spacing: 8) {
                Button(action: goBack) {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 14, weight: .semibold))
                        if badgeCount > 0 {
                            Text("\(badgeCount)")
                                .font(.system(size: 11, weight: .bold).monospacedDigit())
                                .foregroundStyle(palette.canvas)
                                .padding(.horizontal, 5)
                                .frame(minWidth: 17, minHeight: 17)
                                .background(palette.fg, in: Capsule())
                        }
                    }
                    .padding(.horizontal, badgeCount > 0 ? 9 : 0)
                    .frame(minWidth: 34, minHeight: 34)
                    .liquidGlass(in: Capsule())
                    .contentShape(Rectangle().inset(by: -5))
                }
                .buttonStyle(LiquidGlassPressStyle())
                .accessibilityLabel("Back")

                Spacer(minLength: 0)

                centerPill

                Spacer(minLength: 0)

                if let menu {
                    Button(action: menu) {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 14, weight: .semibold))
                            .frame(width: 34, height: 34)
                            .liquidGlass(in: Circle())
                            .contentShape(Rectangle().inset(by: -5))
                    }
                    .buttonStyle(LiquidGlassPressStyle())
                    .accessibilityLabel("Thread actions")
                } else {
                    Color.clear.frame(width: 34, height: 34)
                }
            }
        }
        .lineLimit(1)
        .foregroundStyle(palette.fg)
        .buttonStyle(.plain)
        .padding(.horizontal, 12)
        .padding(.vertical, 5)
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
        let content = HStack(spacing: 6) {
            if let bot {
                BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 18, mood: .idle)
                Text(bot.name)
                    .font(.system(size: 14, weight: .semibold))
            } else {
                Text(title)
                    .font(.system(size: 14, weight: .semibold))
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 34)
        .liquidGlass(in: Capsule())

        if let menu {
            Button(action: menu) { content }
                .buttonStyle(LiquidGlassPressStyle(scale: 0.96))
                .accessibilityHint("Shows thread actions")
        } else {
            content
        }
    }
}
