import ScuttleCore
import SwiftUI

struct ModelChoice: Identifiable, Equatable {
    let selection: ModelSelection
    let label: String
    let efforts: [String]?
    let defaultEffort: String?

    var id: String { "\(selection.providerId)/\(selection.model)" }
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
    var startedEditing: (() -> Void)?
    var created: ((String, String) -> Void)?
    var thread: ThreadItem?
    var botName: String?
    var isRunning = false
    var initialDraft = ""
    var openSettings: (() -> Void)?
    @Environment(WorkspacePreferences.self) private var prefs

    var body: some View {
        let workspace = store.activeWorkspace
        let choices = workspace.modelChoices.filter { !prefs.isHiddenModel($0.id) }
        ComposerEditor(
            store: store, context: $context, project: project, manage: manage,
            startedEditing: startedEditing, created: created, thread: thread, botName: botName,
            isRunning: isRunning, defaultChoice: defaultChoice(from: choices),
            branches: branches(in: workspace), openSettings: openSettings, draft: initialDraft)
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
    let startedEditing: (() -> Void)?
    let created: ((String, String) -> Void)?
    let thread: ThreadItem?
    let botName: String?
    let isRunning: Bool
    let defaultChoice: ModelChoice?
    let branches: [String]
    let openSettings: (() -> Void)?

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
                .font(.footnote).padding(.horizontal, 8)
            }
            if let error {
                HStack {
                    Text(error).foregroundStyle(palette.danger)
                    Spacer()
                    Button("Retry", action: send).disabled(busy).foregroundStyle(palette.accentText)
                }
                .font(.footnote).padding(.horizontal, 8)
            }
            if let manage {
                DraftContextStrip(store: store, context: $context, project: project, branches: branches, manage: manage)
                    .disabled(busy || pendingId != nil)
            }
            VStack(alignment: .leading, spacing: 10) {
                input
                    .padding(.horizontal, 6)
                    .padding(.top, 4)
                actions
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .liquidGlass(in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        }
        .foregroundStyle(palette.fg).buttonStyle(.plain)
        .padding(.horizontal, 12)
        .padding(.bottom, 12)
        .onChange(of: draft.isEmpty) {
            if !draft.isEmpty { startedEditing?() }
        }
        .onChange(of: store.activeEnvironmentId, initial: true) { restoreFailedDraft() }
        .onChange(of: failedDrafts.version) { restoreFailedDraft() }
        .onAppear { mounted = true }
        .onDisappear { mounted = false }
        .onChange(of: store.activeEnvironmentId) {
            override = nil
            effort = nil
            pendingId = nil
            error = nil
            sendToken = nil
            busy = false
        }
        .sheet(isPresented: $pickingModel) {
            ModelPickerSheet(
                store: store, selected: choice, effort: effort,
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
        let placeholder = botName.map { "Message \($0)" } ?? (manage == nil ? "Reply…" : "Message Scuttle")
        if snapshot {
            Text(placeholder)
                .font(.system(size: 16))
                .foregroundStyle(palette.fgSubtle)
                .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
        } else {
            let prompt = Text(placeholder).foregroundStyle(palette.fgSubtle)
            TextField(placeholder, text: $draft, prompt: prompt, axis: .vertical)
                .textFieldStyle(.plain)
                .font(.system(size: 16))
                .lineLimit(1...7)
                .frame(minHeight: 28, alignment: .topLeading)
                .focused($focused)
                .tint(palette.accent)
        }
    }

    private var actions: some View {
        let empty = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(spacing: 10) {
            AttachmentMenu(text: $draft).disabled(busy)
            modelTrigger.disabled(busy)
            Spacer(minLength: 0)
            if !isRunning || !empty {
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(empty ? palette.fgSubtle : palette.onPrimary)
                        .frame(width: 34, height: 34)
                        .background {
                            if empty {
                                Circle().fill(palette.edgeInk.opacity(0.11))
                            } else {
                                Circle().fill(
                                    LinearGradient(
                                        colors: [palette.primaryTop, palette.primaryFill],
                                        startPoint: .top, endPoint: .bottom
                                    )
                                )
                            }
                        }
                        .contentShape(Rectangle().inset(by: -4))
                }
                .disabled(busy || empty)
                .accessibilityLabel(isRunning ? "Queue" : "Send")
            }
            if isRunning, let thread {
                Button {
                    Task { await store.interruptTurn(threadId: thread.id) }
                } label: {
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .fill(palette.danger)
                        .frame(width: 11, height: 11)
                        .frame(width: 34, height: 34)
                        .background(palette.danger.opacity(0.16), in: Circle())
                        .overlay { Circle().strokeBorder(palette.danger.opacity(0.32), lineWidth: 0.75) }
                        .contentShape(Rectangle().inset(by: -4))
                }
                .accessibilityLabel("Stop")
            }
        }
    }

    private var modelTrigger: some View {
        Button {
            pickingModel = true
        } label: {
            HStack(spacing: 5) {
                if let kind = choice?.selection.providerKind {
                    Circle()
                        .fill(palette.usageProviderColor(kind))
                        .frame(width: 6, height: 6)
                }
                Text(shortModelLabel)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                if let level = displayedEffort, !level.isEmpty {
                    Text(level.capitalized)
                        .font(.system(size: 12))
                        .foregroundStyle(palette.fgSubtle)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(palette.fgFaint)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.85)
            .frame(minHeight: 34)
            .contentShape(Rectangle().inset(by: -4))
        }
        .accessibilityLabel("Choose model")
    }

    private var shortModelLabel: String {
        guard let label = choice?.label else { return "No models" }
        return label.hasPrefix("Claude ") ? String(label.dropFirst(7)) : label
    }

    private var displayedEffort: String? {
        let selected = effort ?? choice?.selection.effort
        return selected?.isEmpty == false ? selected : choice?.defaultEffort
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
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        let submitted = draft
        draft = ""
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
                    let outcome = try await store.sendTurn(
                        threadId: id, prompt: text, mode: queueOnServer ? "queue" : "auto",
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
