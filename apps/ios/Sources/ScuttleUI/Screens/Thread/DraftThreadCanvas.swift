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
    let created: (String, String, String) -> Void

    @Environment(\.palette) private var palette
    @State private var projectId: WorkspacePool.Entry.ID?
    @State private var sendingPrompt: OutgoingMessage?

    var body: some View {
        let pool = WorkspacePool(store)

        ScuttleScroll(anchorsToBottom: true) {
            if let sendingPrompt {
                VStack(alignment: .leading, spacing: 16) {
                    TurnTime(date: sendingPrompt.sent)
                    UserBubble(store: store, text: sendingPrompt.prompt, photos: sendingPrompt.photos, sent: sendingPrompt.sent)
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
                DraftWelcome(store: store, available: !pool.targets.isEmpty, manage: manage)
                    .transition(.opacity)
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.86), value: sendingPrompt?.sent)
        .foregroundStyle(palette.fg)
        .safeAreaInset(edge: .top, spacing: 0) {
            CanvasHeader(leading: .drawer, badgeCount: badgeCount, onLeading: openDrawer) {
                Spacer(minLength: 0)
                DraftContextMenu(pool: pool, selection: $projectId)
                    .disabled(sendingPrompt != nil)
                Spacer(minLength: 0)
                Color.clear.frame(width: 44, height: 44)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerDock(
                store: store, pool: pool, projectId: projectId, focusOnOpen: focusOnOpen, created: created, openSettings: openSettings,
                onOptimisticSend: { prompt, photos in
                    sendingPrompt = prompt.map { OutgoingMessage(prompt: $0, index: 0, photos: photos) }
                })
        }
        .onChange(of: store.activeEnvironmentId) {
            projectId = nil
            sendingPrompt = nil
        }
    }
}

private struct DraftWelcome: View {
    let store: ScuttleStore
    let available: Bool
    let manage: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(spacing: 14) {
            if unavailable {
                ConnectionRecovery(store: store, manage: manage)
            } else {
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

    private var unavailable: Bool {
        !available && (store.environmentsError != nil || !store.environments.isEmpty)
            && !store.environmentsLoading && !store.connections.values.contains { $0.refreshing }
    }

    private var blocker: String? {
        if available || store.environmentsLoading { return nil }
        return store.environments.isEmpty ? "Pair a machine or add a server URL to start a thread." : nil
    }
}
