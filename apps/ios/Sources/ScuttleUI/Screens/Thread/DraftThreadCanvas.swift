import ScuttleCore
import SwiftUI

enum ThreadDraft {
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
    var focusOnOpen = false
    let openDrawer: () -> Void
    let manage: () -> Void
    let openSettings: () -> Void
    let created: (String, String) -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var projectId: String?
    @State private var sendingPrompt: String?

    var body: some View {
        ScuttleScroll(anchorsToBottom: true) {
            if let sendingPrompt {
                VStack(alignment: .leading, spacing: 16) {
                    UserBubble(text: sendingPrompt)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                    StartingWorkLine()
                        .transition(.opacity)
                }
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 16)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay {
            if sendingPrompt == nil {
                DraftWelcome(store: store, manage: manage)
                    .transition(.opacity)
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.86), value: sendingPrompt)
        .foregroundStyle(palette.fg)
        .safeAreaInset(edge: .top, spacing: 0) {
            CanvasHeader(leading: .drawer, badgeCount: badgeCount, onLeading: openDrawer) {
                Spacer(minLength: 0)
                DraftContextMenu(store: store, projectId: $projectId, project: project, manage: manage)
                    .disabled(sendingPrompt != nil)
                Spacer(minLength: 0)
                Color.clear.frame(width: 44, height: 44)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerDock(
                store: store, project: project, focusOnOpen: focusOnOpen, created: created, openSettings: openSettings,
                onOptimisticSend: { prompt in sendingPrompt = prompt })
        }
        .onChange(of: store.activeEnvironmentId) {
            projectId = nil
            sendingPrompt = nil
        }
    }

    private var workspace: WorkspaceSnapshot { store.activeWorkspace }
    private var project: Project? {
        workspace.localThreadProjects.first { $0.id == projectId } ?? prefs.project(in: workspace)
    }
}

private struct DraftWelcome: View {
    let store: ScuttleStore
    let manage: () -> Void

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 14) {
            ScuttleMarkView(size: 40, color: palette.fgMuted)
            Text(greeting)
                .font(.geist(size: 26, weight: .medium))
                .tracking(-0.5)
                .foregroundStyle(palette.fg)
                .multilineTextAlignment(.center)
                .lineLimit(2)

            if let blocker {
                VStack(spacing: 12) {
                    Text(blocker)
                        .font(.geist(size: 15))
                        .foregroundStyle(palette.fgSubtle)
                        .multilineTextAlignment(.center)
                    Button(action: manage) {
                        Text(store.environments.isEmpty ? "Set up a machine" : "Environments")
                            .font(.geist(size: 15, weight: .semibold))
                            .foregroundStyle(palette.fg)
                            .padding(.horizontal, 18)
                            .frame(height: 40)
                            .scuttleGlassControl(in: Capsule())
                            .contentShape(Capsule())
                    }
                    .buttonStyle(PressableStyle(pressedScale: 0.96))
                }
                .padding(.top, 4)
            }
        }
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { Keyboard.dismiss() }
    }

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: .now)
        let part = switch hour {
        case 5..<12: "Good morning"
        case 12..<18: "Good afternoon"
        default: "Good evening"
        }
        guard case .signedIn(let user, _, _) = store.auth,
              let first = user.displayName.split(separator: " ").first
        else { return part }
        return "\(part), \(first)"
    }

    private var blocker: String? {
        guard let env = store.activeEnvironment else {
            if store.environmentsLoading { return nil }
            if let error = store.environmentsError { return error }
            return store.environments.isEmpty
                ? "Pair a machine or add a server URL to start a thread."
                : "Choose a machine to start a thread."
        }
        guard env.isOnline else { return "\(prefs.name(env)) is offline." }
        return store.activeConnection?.lastError
    }
}
