import ScuttleCore
import SwiftUI

struct ModelChoice: Identifiable, Equatable {
    let selection: ModelSelection
    let label: String
    let efforts: [String]?
    let defaultEffort: String?

    var id: String { "\(selection.providerId)/\(selection.model)" }

    func inProject(_ catalog: WorkspaceSnapshot, effort: String?) -> ModelChoice? {
        guard let match = catalog.modelChoices.first(where: {
            $0.selection.providerId == selection.providerId && $0.selection.providerKind == selection.providerKind
                && $0.selection.model == selection.model
        }) else { return nil }

        guard let level = effort ?? selection.effort, match.efforts?.contains(level) == true else { return match }

        return ModelChoice(
            selection: match.selectionWithEffort(level), label: match.label,
            efforts: match.efforts, defaultEffort: match.defaultEffort)
    }

    func selectionWithEffort(_ effort: String?) -> ModelSelection {
        let level = effort ?? selection.effort

        return ModelSelection(
            providerId: selection.providerId, providerKind: selection.providerKind,
            model: selection.model, effort: level == "" ? nil : level)
    }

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
    var pool: WorkspacePool?
    var projectId: WorkspacePool.Entry.ID?
    var thread: ThreadItem?
    var botName: String?
    var isRunning = false
    var initialDraft = ""
    var focusOnOpen = false
    var created: ((String, String, String) -> Void)?
    var openSettings: (() -> Void)?
    var onOptimisticSend: ((String?, [AttachmentUpload]) -> Void)?
    @Environment(WorkspacePreferences.self) private var prefs

    var body: some View {
        let catalog = pool?.catalog(for: projectId) ?? store.activeWorkspace
        let choices = catalog.modelChoices.filter { !prefs.isHiddenModel($0.id) }
        ComposerEditor(
            store: store, pool: pool, projectId: projectId, catalog: catalog, created: created, thread: thread, botName: botName,
            isRunning: isRunning, focusOnOpen: focusOnOpen, defaultChoice: defaultChoice(from: choices),
            openSettings: openSettings, onOptimisticSend: onOptimisticSend, draft: initialDraft)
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
}

private struct ComposerEditor: View {
    let store: ScuttleStore
    let pool: WorkspacePool?
    let projectId: WorkspacePool.Entry.ID?
    let catalog: WorkspaceSnapshot
    let created: ((String, String, String) -> Void)?
    let thread: ThreadItem?
    let botName: String?
    let isRunning: Bool
    let focusOnOpen: Bool
    let defaultChoice: ModelChoice?
    let openSettings: (() -> Void)?
    let onOptimisticSend: ((String?, [AttachmentUpload]) -> Void)?

    @Environment(FailedDrafts.self) private var failedDrafts
    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State var draft: String
    @State private var uploads: [AttachmentUpload] = []
    @State private var loadingUploads = false
    @State private var override: ModelChoice?
    @State private var effort: String?
    @State private var pendingId: String?
    @State private var busy = false
    @State private var mounted = false
    @State private var draftEnvironment: String?
    @State private var sendToken: UUID?
    @State private var error: String?
    @State private var pickingModel = false
    @State private var submittedAt: Date?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 8) {
            if let error {
                ComposerNotice {
                    Text(error).foregroundStyle(palette.danger)
                    Spacer(minLength: 8)
                    Button("Retry", action: send).disabled(busy).foregroundStyle(palette.accentText)
                }
            }

            ComposerCard(
                draft: $draft, uploads: $uploads, loadingUploads: loadingUploads,
                focused: $focused,
                placeholder: botName.map { "Message \($0)" } ?? "Ask anything",
                send: sendState,
                onSend: send,
                onStop: stop
            ) {
                AttachmentMenu(text: $draft, uploads: $uploads, loadingUploads: $loadingUploads)
                    .disabled(busy || loadingUploads)
            } model: {
                ModelCapsule(choice: choice, effort: effort) { pickingModel = true }
                    .disabled(busy)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 6)
        .task(id: submittedAt) {
            guard submittedAt != nil, focused else { return }
            try? await Task.sleep(for: .milliseconds(245))
            guard !Task.isCancelled, draft.isEmpty, uploads.isEmpty else { return }
            focused = false
        }
        .animation(Motion.snappy, value: error)
        .onChange(of: failedDrafts.version) {
            if mounted { restoreFailedDraft() }
        }
        .onAppear {
            mounted = true
            draftEnvironment = store.activeEnvironmentId
            restoreFailedDraft()
            if focusOnOpen && !snapshot { focused = true }
        }
        .onDisappear {
            mounted = false
            guard let thread, let draftEnvironment, !draft.isEmpty || !uploads.isEmpty else { return }
            failedDrafts.save(draft, environment: draftEnvironment, thread: thread.id, uploads: uploads)
            uploads = []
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
        .onChange(of: projectId) {
            override = override?.inProject(catalog, effort: effort)
            effort = nil
            error = nil
        }
        .sheet(isPresented: $pickingModel) {
            ModelPickerSheet(
                workspace: catalog, selected: choice, effort: effort,
                onSelect: { picked, level in
                    override = picked
                    effort = level
                },
                onOpenProviders: openSettings
            )
            .environment(prefs)
            .scuttleSheet(palette: palette, size: .full)
        }
    }

    private var sendState: SendState {
        let empty = uploads.isEmpty && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if busy || loadingUploads { return .busy }
        if isRunning && empty && thread != nil { return .stop }
        if empty { return .idle }
        guard isRunning else { return .send }
        return store.preferences.activeTurnDispatch == "steer" ? .steer : .queue
    }

    private func stop() {
        guard let thread else { return }
        Task { await store.interruptTurn(threadId: thread.id) }
    }

    private func restoreFailedDraft() {
        guard let env = store.activeEnvironmentId,
            let restored = failedDrafts.take(environment: env, thread: thread?.id)
        else { return }
        draft = [restored.text, draft].filter { !$0.isEmpty }.joined(separator: "\n")
        uploads.insert(contentsOf: restored.uploads, at: 0)
    }

    private var choice: ModelChoice? { override ?? defaultChoice }

    private func attachmentTitle(_ files: [AttachmentUpload]) -> String {
        guard let first = files.first else { return "Attachment" }
        return first.isImage ? "Photo" : first.name
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !loadingUploads, !text.isEmpty || !uploads.isEmpty else { return }
        guard let choice else {
            error = "No models available — enable or sign in to a provider in Settings."
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
            return
        }
        let selection = choice.selectionWithEffort(effort)
        let env = store.activeEnvironmentId
        let destination = pool?.target(for: projectId, model: choice)
        guard thread != nil || destination != nil else {
            error = "This project or model is unavailable. Choose another."
            return
        }

        error = nil
        let submitted = draft
        let submittedUploads = uploads
        uploads = []
        draft = ""
        let queueOnServer = isRunning && thread != nil

        if queueOnServer {
            focused = false
        } else {
            submittedAt = .now
            onOptimisticSend?(text, submittedUploads)
        }

        let targetThread = thread?.id ?? pendingId
        let token = UUID()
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
                guard env == store.activeEnvironmentId else {
                    if let env { failedDrafts.save(submitted, environment: env, thread: targetThread, uploads: submittedUploads) }
                    return
                }
                let id: String
                if let existing = targetThread {
                    id = existing
                    let dispatchMode = queueOnServer ? store.preferences.activeTurnDispatch : "auto"
                    try await store.sendTurn(
                        threadId: id, prompt: text, mode: dispatchMode,
                        modelSelection: override == nil && effort == nil ? nil : selection,
                        uploads: submittedUploads)
                } else if let destination {
                    let resolvedProject: Project
                    if let projectId {
                        guard let project = destination.workspace.localThreadProjects.first(where: { $0.id == projectId.project }) else {
                            throw APIError(statusCode: 404, message: "Project unavailable.")
                        }
                        resolvedProject = project
                    } else {
                        resolvedProject = try await store.ensureScratchProject(in: destination.id)
                        guard mounted, env == store.activeEnvironmentId, sendToken == token else { return }
                    }
                    let detail = try await store.createThread(
                        projectId: resolvedProject.id,
                        prompt: text,
                        title: text.isEmpty ? attachmentTitle(submittedUploads) : ThreadDraft.title(text),
                        runtime: "local",
                        branch: resolvedProject.defaultBranch,
                        model: selection,
                        runtimeMode: "full-access",
                        interactionMode: "default", environmentId: destination.id, uploads: submittedUploads
                    )
                    guard mounted, env == store.activeEnvironmentId, sendToken == token else { return }
                    id = detail.thread.id
                    pendingId = id
                } else {
                    return
                }
                guard mounted, env == store.activeEnvironmentId, sendToken == token else { return }
                if thread == nil || override != nil { prefs["recentModel"] = choice.id }
                if let destination {
                    withTransaction(Transaction(animation: nil)) { created?(destination.id, id, draft) }
                }
            } catch {
                guard mounted, env == store.activeEnvironmentId, sendToken == token else {
                    if let env { failedDrafts.save(submitted, environment: env, thread: targetThread, uploads: submittedUploads) }
                    return
                }
                draft = [submitted, draft].filter { !$0.isEmpty }.joined(separator: "\n")
                uploads.insert(contentsOf: submittedUploads, at: 0)
                onOptimisticSend?(nil, [])
                let message = error.localizedDescription
                if queueOnServer && ((error as? APIError)?.statusCode ?? 0) < 400 {
                    self.error = "Couldn’t confirm delivery. Check the conversation before retrying."
                } else {
                    self.error = thread == nil && message.isEmpty ? "Couldn’t start the thread." : message
                }
                Haptics.warning(enabled: store.preferences.hapticsEnabled)
                if let id = thread?.id ?? pendingId {
                    await store.openThread(id)
                }
            }
        }
    }
}
