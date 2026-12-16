import ScuttleCore
import SwiftUI

struct EnvironmentHandoffCard: View {
    let handoff: EnvironmentHandoff
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var isExpanded = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                ScuttleIcon(.arrowLeftRight, size: 16)
                    .foregroundStyle(palette.fgMuted)
                    .frame(width: 28, height: 28)
                    .background(palette.fg.opacity(0.06), in: Circle())

                VStack(alignment: .leading, spacing: 2) {
                    Text("Moved to \(machineName(handoff.to))")
                        .font(.geist(size: 15, weight: .medium))
                        .foregroundStyle(palette.fg)
                        .lineLimit(1)
                    Text(metaText)
                        .font(.geist(size: 13.5))
                        .foregroundStyle(palette.fgMuted)
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                Button {
                    withAnimation(Motion.gentle) { isExpanded.toggle() }
                } label: {
                    HStack(spacing: 4) {
                        Text(isExpanded ? "Hide" : "Handoff")
                        ScuttleIcon(.chevronDown, size: 13)
                            .rotationEffect(.degrees(isExpanded ? 180 : 0))
                    }
                    .font(.geist(size: 13.5, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                    .padding(.horizontal, 8)
                    .frame(minHeight: 28)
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
                        .font(.geist(size: 13, mono: true))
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

    private func machineName(_ binding: EnvironmentBinding?) -> String {
        ResolvedEnvironment(store: store, prefs: prefs, hostId: store.activeEnvironmentId, binding: binding)
            .name ?? "This machine"
    }

    private var metaText: String {
        let sourceLabel = machineName(handoff.from)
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
    let hostEnvironmentId: String?
    @Environment(WorkspacePreferences.self) private var prefs
    private var agent: AgentItem? {
        guard let hostEnvironmentId else { return nil }
        return store.connections[hostEnvironmentId]?.workspace?.agents.first { $0.threadId == thread.id }
    }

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
                                        .font(.geist(size: 16, weight: .medium))
                                        .foregroundStyle(palette.fg)
                                        .lineLimit(1)
                                        .truncationMode(.tail)
                                    Text(destination.detail)
                                        .font(.geist(size: 13, mono: true))
                                        .foregroundStyle(palette.fgSubtle)
                                        .lineLimit(1)
                                        .truncationMode(.tail)
                                }
                                Spacer()
                                ScuttleIcon(.check, size: 17)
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
                        icon: .folder
                    )
                }

                if let errorMessage {
                    Label(errorMessage, icon: .dangerCircle)
                        .font(.geist(size: 14.5))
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
        agent?.environment?.id ?? thread.environment?.id
    }

    private var destinations: [Destination] {
        var list: [Destination] = []
        let host = store.environments.first { $0.id == hostEnvironmentId }

        if currentBindingId != nil && currentBindingId != hostEnvironmentId {
            list.append(
                Destination(
                    id: "__host__",
                    targetId: nil,
                    name: host.map(prefs.name) ?? "This machine",
                    detail: "Host machine",
                    isOnline: host?.isOnline ?? true
                )
            )
        }

        for env in store.environments where env.id != currentBindingId && env.id != hostEnvironmentId {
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
                _ = try await store.queueConversationMove(
                    threadId: thread.id, targetEnvironmentId: chosen.targetId, hostEnvironmentId: hostEnvironmentId)
            } else {
                _ = try await store.moveConversation(
                    threadId: thread.id,
                    agentId: agent?.id,
                    targetEnvironmentId: chosen.targetId,
                    targetCwd: chosen.targetId == nil || trimmed.isEmpty ? nil : trimmed,
                    hostEnvironmentId: hostEnvironmentId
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
