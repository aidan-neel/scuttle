import ScuttleCore
import SwiftUI

struct EnvironmentHandoffCard: View {
    let handoff: EnvironmentHandoff
    let hostName: String

    @Environment(\.palette) private var palette
    @State private var isExpanded = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "arrow.left.arrow.right")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                    .frame(width: 28, height: 28)
                    .background(palette.fg.opacity(0.06), in: Circle())

                VStack(alignment: .leading, spacing: 2) {
                    Text("Moved to \(targetLabel)")
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(palette.fg)
                        .lineLimit(1)
                    Text(metaText)
                        .font(.system(size: 12))
                        .foregroundStyle(palette.fgMuted)
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                Button {
                    withAnimation(Motion.gentle) { isExpanded.toggle() }
                } label: {
                    HStack(spacing: 4) {
                        Text(isExpanded ? "Hide" : "Handoff")
                        Image(systemName: "chevron.down")
                            .font(.system(size: 9, weight: .semibold))
                            .rotationEffect(.degrees(isExpanded ? 180 : 0))
                    }
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                    .padding(.horizontal, 8)
                    .frame(height: 28)
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressableStyle(pressedScale: 0.96))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)

            if isExpanded {
                Hairline()
                VStack(alignment: .leading, spacing: 8) {
                    Text(cwdLine)
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(palette.fgSubtle)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    MarkdownView(text: handoff.summary)
                }
                .padding(12)
                .transition(.opacity)
            }
        }
        .background(palette.panel.opacity(0.72), in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    private var targetLabel: String {
        handoff.to?.name ?? hostName
    }

    private var sourceLabel: String {
        handoff.from?.name ?? hostName
    }

    private var metaText: String {
        let ago = Formatting.relativeTime(handoff.createdAt)
        return ago == "—" ? "From \(sourceLabel) · Handoff" : "From \(sourceLabel) · \(ago)"
    }

    private var cwdLine: String {
        handoff.fromCwd == handoff.toCwd ? handoff.toCwd : "\(handoff.fromCwd) → \(handoff.toCwd)"
    }
}

struct MoveEnvironmentSheet: View {
    let store: ScuttleStore
    let thread: ThreadItem
    let agent: AgentItem?
    @Environment(WorkspacePreferences.self) private var prefs

    private var queued: Bool {
        thread.status.isRunning || thread.status.isNeedsInput || thread.pendingEnvironmentMove != nil
    }

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var selectedTargetId: String?
    @State private var targetCwd: String = ""
    @State private var isBusy = false
    @State private var errorMessage: String?

    var body: some View {
        SheetScaffold(
            title: "Move \(subjectName)",
            subtitle: "Scuttle writes a handoff summary, then picks up in a fresh session there."
        ) {
            VStack(alignment: .leading, spacing: 16) {
                GroupedSection(title: "Destination") {
                    ForEach(Array(destinations.enumerated()), id: \.element.id) { index, destination in
                        if index > 0 {
                            Hairline(leadingInset: 48)
                        }
                        Button {
                            Haptics.selection(enabled: store.preferences.hapticsEnabled)
                            selectedTargetId = destination.id
                        } label: {
                            HStack(spacing: 10) {
                                StatusDot(color: destination.isOnline ? palette.success : palette.fgSubtle)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(destination.name)
                                        .font(.system(size: 14.5, weight: .medium))
                                        .foregroundStyle(palette.fg)
                                    Text(destination.detail)
                                        .font(.system(size: 11.5, design: .monospaced))
                                        .foregroundStyle(palette.fgSubtle)
                                }
                                Spacer()
                                Image(systemName: "checkmark")
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundStyle(palette.accentText)
                                    .opacity(resolvedTargetId == destination.id ? 1 : 0)
                            }
                            .padding(.horizontal, 14)
                            .frame(minHeight: 50)
                        }
                        .buttonStyle(RowButtonStyle())
                    }
                }

                if !queued {
                    ScuttleField(
                        placeholder: "Workspace folder (optional, e.g. ~/repo)",
                        text: $targetCwd,
                        kind: .url,
                        systemImage: "folder"
                    )
                }

                if let errorMessage {
                    Label(errorMessage, systemImage: "exclamationmark.circle")
                        .font(.system(size: 13))
                        .foregroundStyle(palette.warning)
                }

                Button {
                    Task { await move() }
                } label: {
                    Text(isBusy ? "Moving…" : moveTitle)
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(isBusy || resolvedTargetId == nil)
            }
        }
        .onAppear {
            if selectedTargetId == nil {
                selectedTargetId = destinations.first?.id
            }
            if targetCwd.isEmpty, !thread.cwd.isEmpty {
                targetCwd = thread.cwd
            }
        }
    }

    private struct Destination: Identifiable {
        let id: String
        let targetId: String?
        let name: String
        let detail: String
        let isOnline: Bool
    }

    private var subjectName: String {
        agent?.name ?? thread.title
    }

    private var currentBindingId: String? {
        thread.environment?.id
    }

    private var destinations: [Destination] {
        var list: [Destination] = []
        let activeHostId = store.activeEnvironmentId
        let activeHostName = store.activeEnvironment.map(prefs.name) ?? "This machine"

        if currentBindingId != nil {
            list.append(
                Destination(
                    id: "__host__",
                    targetId: nil,
                    name: activeHostName,
                    detail: "Host machine",
                    isOnline: store.activeEnvironment?.isOnline ?? true
                )
            )
        }

        for env in store.environments where env.id != currentBindingId && env.id != activeHostId {
            list.append(
                Destination(
                    id: env.id,
                    targetId: env.id,
                    name: prefs.name(env),
                    detail: "\(env.hostname) · \(env.osDisplayName)",
                    isOnline: env.isOnline
                )
            )
        }
        return list
    }

    private var resolvedTargetId: String? {
        selectedTargetId ?? destinations.first?.id
    }

    private var moveTitle: String { queued ? "Move after this turn" : "Move and continue here" }

    private func move() async {
        guard !isBusy, let chosen = destinations.first(where: { $0.id == resolvedTargetId }) else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        let trimmed = targetCwd.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            if queued {
                _ = try await store.queueConversationMove(threadId: thread.id, targetEnvironmentId: chosen.targetId)
            } else {
                _ = try await store.moveConversation(
                    threadId: thread.id,
                    agentId: agent?.id,
                    targetEnvironmentId: chosen.targetId,
                    targetCwd: chosen.targetId == nil || trimmed.isEmpty ? nil : trimmed
                )
            }
            Haptics.success(enabled: store.preferences.hapticsEnabled)
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}
