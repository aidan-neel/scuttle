import ScuttleCore
import SwiftUI

struct ModelChoice: Identifiable, Equatable {
    let selection: ModelSelection
    let label: String
    let efforts: [String]?
    let defaultEffort: String?

    var id: String { "\(selection.providerId)/\(selection.model)" }

    static func effortLabel(_ level: String) -> String {
        level == "xhigh" ? "Extra high" : level.capitalized
    }

    func displayLabel(effort: String?) -> String {
        guard let level = effort ?? selection.effort, !level.isEmpty else { return label }
        return "\(label) · \(Self.effortLabel(level))"
    }
}

extension WorkspaceSnapshot {
    var localThreadProjects: [Project] { projects.filter(\.canCreateLocalThread) }

    var modelChoices: [ModelChoice] {
        let ready = providers.filter(\.isReady)
        let source = ready.isEmpty ? providers.filter { $0.enabled != false } : ready
        return source.flatMap { provider in
            (provider.models ?? []).map { model in
                ModelChoice(
                    selection: ModelSelection(
                        providerId: provider.id, providerKind: provider.kind, model: model.id,
                        effort: model.defaultEffort ?? provider.defaultEffort),
                    label: model.displayName, efforts: model.efforts,
                    defaultEffort: model.defaultEffort ?? provider.defaultEffort
                )
            }
        }
    }
}

struct ComposerDock: View {
    let store: ScuttleStore
    @Binding var context: ThreadDraft
    var project: Project?
    var manage: (() -> Void)?
    var moveEnvironment: (() -> Void)?
    var startedEditing: (() -> Void)?
    var created: ((String, String) -> Void)?
    var thread: ThreadItem?
    var botName: String?
    var isRunning = false
    var initialDraft = ""
    var openSettings: (() -> Void)?
    var onOptimisticSend: ((String?) -> Void)?
    @Environment(WorkspacePreferences.self) private var prefs

    var body: some View {
        let workspace = store.activeWorkspace
        let choices = workspace.modelChoices.filter { !prefs.isHiddenModel($0.id) }
        ComposerEditor(
            store: store, context: $context, project: project, manage: manage,
            moveEnvironment: moveEnvironment,
            startedEditing: startedEditing, created: created, thread: thread, botName: botName,
            isRunning: isRunning, defaultChoice: defaultChoice(from: choices),
            branches: branches(in: workspace), openSettings: openSettings,
            onOptimisticSend: onOptimisticSend, draft: initialDraft)
    }

    private func defaultChoice(from choices: [ModelChoice]) -> ModelChoice? {
        if let current = thread?.modelSelection {
            let match = choices.first {
                $0.selection.providerId == current.providerId && $0.selection.model == current.model
            }
            return ModelChoice(
                selection: current, label: match?.label ?? current.displayName,
                efforts: match?.efforts, defaultEffort: match?.defaultEffort)
        }
        let preferred = prefs.preferred("model")
        return choices.first { $0.id == preferred } ?? choices.first
    }

    private func branches(in workspace: WorkspaceSnapshot) -> [String] {
        guard let project else { return [] }
        let names = workspace.threads.lazy.filter { $0.projectId == project.id }.map(\.branch)
        return Set(names).union([project.defaultBranch]).sorted()
    }
}

private struct ComposerEditor: View {
    let store: ScuttleStore
    @Binding var context: ThreadDraft
    let project: Project?
    let manage: (() -> Void)?
    let moveEnvironment: (() -> Void)?
    let startedEditing: (() -> Void)?
    let created: ((String, String) -> Void)?
    let thread: ThreadItem?
    let botName: String?
    let isRunning: Bool
    let defaultChoice: ModelChoice?
    let branches: [String]
    let openSettings: (() -> Void)?
    let onOptimisticSend: ((String?) -> Void)?

    @Environment(FollowUpQueue.self) private var queue
    @Environment(FailedDrafts.self) private var failedDrafts
    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State var draft: String
    @State private var override: ModelChoice?
    @State private var effort: String?
    @State private var pendingId: String?
    @State private var busy = false
    @State private var mounted = false
    @State private var draftEnvironment: String?
    @State private var sendToken: UUID?
    @State private var error: String?
    @State private var confirmation: UUID?
    @State private var pickingModel = false
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 8) {
            if let confirmation {
                Text("Queued on server").font(.footnote).foregroundStyle(palette.fgSubtle)
                    .task(id: confirmation) {
                        try? await Task.sleep(for: .seconds(2))
                        if !Task.isCancelled { self.confirmation = nil }
                    }
            }
            if let thread, let message = queue.first(in: store.activeEnvironmentId, thread: thread.id) {
                HStack {
                    Text(message.error ?? "Queued on this device · \(message.prompt)")
                        .lineLimit(message.error == nil ? 1 : nil)
                        .foregroundStyle(message.error == nil ? palette.fgSubtle : palette.danger)
                    Spacer()
                    if message.error != nil || needsRetry(message, thread: thread) {
                        Button("Retry") { queue.retry(message) }.foregroundStyle(palette.accentText)
                    }
                    Button(message.error == nil ? "Cancel" : "Restore") {
                        if message.error != nil { draft = message.text }
                        queue.remove(message)
                    }
                    .disabled(message.sending || (message.error != nil && !draft.isEmpty))
                    .foregroundStyle(palette.accentText)
                }
                .font(.footnote).padding(.horizontal, 8).buttonStyle(PressableStyle())
            }
            if let error {
                HStack {
                    Text(error).foregroundStyle(palette.danger)
                    Spacer()
                    Button("Retry", action: send).disabled(busy).foregroundStyle(palette.accentText)
                }
                .font(.footnote).padding(.horizontal, 8).buttonStyle(PressableStyle())
            }
            if let manage {
                contextBar(manage: manage)
            }

            HStack(alignment: .bottom, spacing: 9) {
                AttachmentMenu(text: $draft).disabled(busy)
                input
                    .padding(.vertical, 7)
                modelTrigger.disabled(busy)
                sendOrStopButton
            }
            .padding(.leading, 10)
            .padding(.trailing, 8)
            .padding(.vertical, 7)
            .background(palette.panel, in: RoundedRectangle(cornerRadius: 23, style: .continuous))
        }
        .foregroundStyle(palette.fg).buttonStyle(.plain)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .padding(.top, 4)
        .background(palette.canvas.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Hairline() }
        .onChange(of: draft.isEmpty) {
            if !draft.isEmpty { startedEditing?() }
        }
        .onChange(of: failedDrafts.version) {
            if mounted { restoreFailedDraft() }
        }
        .onAppear {
            mounted = true
            draftEnvironment = store.activeEnvironmentId
            restoreFailedDraft()
            if thread == nil, !snapshot { focused = true }
        }
        .onDisappear {
            mounted = false
            guard let thread, let draftEnvironment, !draft.isEmpty else { return }
            failedDrafts.save(draft, environment: draftEnvironment, thread: thread.id)
            draft = ""
        }
        .onChange(of: store.activeEnvironmentId) {
            if mounted, thread == nil { restoreFailedDraft() }
            override = nil
            effort = nil
            pendingId = nil
            error = nil
            sendToken = nil
            busy = false
        }
        .sheet(isPresented: $pickingModel) {
            ModelPickerSheet(
                workspace: store.activeWorkspace, selected: choice, effort: effort,
                onSelect: { picked, level in
                    override = picked
                    effort = level
                },
                onOpenProviders: openSettings
            )
            .environment(prefs)
            .scuttleSheet(palette: palette, detents: [.medium, .large])
        }
    }

    private func contextBar(manage: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            if let thread {
                ThreadEnvironmentMenu(store: store, thread: thread, move: moveEnvironment, manage: manage)
            } else {
                DraftContextStrip(store: store, context: $context, project: project, branches: branches, manage: manage)
                    .disabled(busy || pendingId != nil)
            }

            Spacer(minLength: 0)

            Button { pickingModel = true } label: {
                Text(choice?.displayLabel(effort: effort) ?? "Choose model")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle(pressedScale: 0.97))
            .disabled(busy)
        }
        .padding(.horizontal, 4)
        .padding(.bottom, -6)
    }

    private func restoreFailedDraft() {
        guard let env = store.activeEnvironmentId,
            let restored = failedDrafts.take(environment: env, thread: thread?.id)
        else { return }
        draft = draft.isEmpty ? restored : restored + "\n" + draft
    }

    private func needsRetry(_ message: FollowUpQueue.Message, thread: ThreadItem) -> Bool {
        guard case .error = thread.status else { return false }
        return !message.allowAfterError && !message.sending
    }

    private var choice: ModelChoice? { override ?? defaultChoice }

    @ViewBuilder private var input: some View {
        let placeholder = botName.map { "Message \($0)" } ?? "Ask anything"
        if snapshot {
            Text(placeholder)
                .font(.system(size: 16))
                .foregroundStyle(palette.fgSubtle)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            let prompt = Text(placeholder).foregroundStyle(palette.fgSubtle)
            TextField(placeholder, text: $draft, prompt: prompt, axis: .vertical)
                .textFieldStyle(.plain)
                .font(.system(size: 16))
                .lineLimit(1...6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .focused($focused)
                .tint(palette.accent)
        }
    }

    @ViewBuilder private var sendOrStopButton: some View {
        let empty = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if isRunning && empty, let thread {
            Button {
                Task { await store.interruptTurn(threadId: thread.id) }
            } label: {
                RoundedRectangle(cornerRadius: 3, style: .continuous)
                    .fill(palette.danger)
                    .frame(width: 11.5, height: 11.5)
                    .frame(width: 34, height: 34)
                    .scuttleRaisedButton(in: Circle())
                    .contentShape(Rectangle().inset(by: -5))
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel("Stop")
        } else {
            Button(action: send) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(empty ? palette.fgSubtle : palette.onPrimary)
                    .frame(width: 34, height: 34)
                    .modifier(SendCircleStyle(active: !empty))
                    .contentShape(Rectangle().inset(by: -5))
            }
            .buttonStyle(PressableStyle())
            .disabled(busy || empty)
            .accessibilityLabel(isRunning ? "Queue" : "Send")
        }
    }

    private var modelTrigger: some View {
        Button {
            pickingModel = true
        } label: {
            HStack(spacing: 4) {
                if let choice {
                    ProviderBrandMark(kind: choice.selection.providerKind, size: 19)
                } else {
                    Image(systemName: "cpu").foregroundStyle(palette.fgMuted)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(palette.fgSubtle)
            }
            .frame(height: 34)
            .padding(.horizontal, 5)
            .contentShape(Rectangle().inset(by: -5))
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(choice.map { "Model: \($0.label)" } ?? "Choose model")
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !text.isEmpty else { return }
        guard let choice else {
            error = "No models available — enable or sign in to a provider in Settings."
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
            return
        }
        let base = choice.selection
        let level = effort ?? base.effort
        let selection = ModelSelection(
            providerId: base.providerId, providerKind: base.providerKind,
            model: base.model, effort: level == "" ? nil : level)
        let env = store.activeEnvironmentId
        let runtimeMode = thread?.runtimeMode ?? "auto"
        let interactionMode = "default"
        error = nil
        let submitted = draft
        draft = ""
        onOptimisticSend?(text)
        let queueOnServer = isRunning && thread != nil
        let targetThread = thread?.id ?? pendingId
        let token = UUID()
        confirmation = nil
        sendToken = token
        busy = true
        Task {
            defer {
                if sendToken == token {
                    busy = false
                    sendToken = nil
                }
            }
            do {
                let id: String
                if let existing = targetThread {
                    id = existing
                    let dispatchMode = queueOnServer ? store.preferences.activeTurnDispatch : "auto"
                    let outcome = try await store.sendTurn(
                        threadId: id, prompt: text, mode: dispatchMode,
                        modelSelection: selection,
                        runtimeMode: runtimeMode, interactionMode: interactionMode)
                    guard mounted, env == store.activeEnvironmentId, sendToken == token else { return }
                    if case .queued = outcome { confirmation = UUID() }
                } else {
                    let resolvedProject: Project
                    if let project, project.canCreateLocalThread {
                        resolvedProject = project
                    } else {
                        resolvedProject = try await store.ensureScratchProject()
                        guard mounted, env == store.activeEnvironmentId, sendToken == token else { return }
                    }
                    let targetBranch = context.branch ?? resolvedProject.defaultBranch
                    let detail = try await store.createThread(
                        projectId: resolvedProject.id,
                        prompt: text,
                        title: ThreadDraft.title(text),
                        runtime: targetBranch == resolvedProject.defaultBranch ? "local" : "worktree",
                        branch: targetBranch,
                        model: selection,
                        runtimeMode: runtimeMode,
                        interactionMode: interactionMode
                    )
                    guard mounted, env == store.activeEnvironmentId, sendToken == token else { return }
                    id = detail.thread.id
                    pendingId = id
                }
                guard mounted, env == store.activeEnvironmentId, sendToken == token else { return }
                if let project { prefs["recentProject"] = project.id }
                if thread == nil || override != nil { prefs["recentModel"] = choice.id }
                withTransaction(Transaction(animation: nil)) { created?(id, draft) }
            } catch {
                let rejected = (error as? APIError).map { (400..<500).contains($0.statusCode) } ?? false
                if queueOnServer, !rejected, let thread, let env {
                    queue.messages.append(.init(
                        environment: env, thread: thread.id, text: text, prompt: text,
                        selection: selection, runtimeMode: runtimeMode, interactionMode: interactionMode,
                        error: FollowUpQueue.uncertainDelivery))
                    return
                }
                guard mounted, env == store.activeEnvironmentId, sendToken == token else {
                    if let env { failedDrafts.save(submitted, environment: env, thread: targetThread) }
                    return
                }
                draft = draft.isEmpty ? submitted : submitted + "\n" + draft
                onOptimisticSend?(nil)
                let message = error.localizedDescription
                self.error = thread == nil && message.isEmpty ? "Couldn’t start the thread." : message
                Haptics.warning(enabled: store.preferences.hapticsEnabled)
                if let id = thread?.id ?? pendingId {
                    await store.openThread(id)
                }
            }
        }
    }
}

private struct SendCircleStyle: ViewModifier {
    let active: Bool
    @Environment(\.palette) private var palette

    @ViewBuilder
    func body(content: Content) -> some View {
        if active {
            content.scuttlePrimaryButton(in: Circle())
        } else {
            content.background(palette.chipFill, in: Circle())
        }
    }
}
