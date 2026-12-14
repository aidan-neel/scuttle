import ScuttleCore
import SwiftUI

@MainActor @Observable
final class FollowUpQueue {
    static let uncertainDelivery = "Couldn’t confirm delivery — check thread or Retry"

    struct Message: Identifiable {
        let id = UUID()
        let environment: String
        let thread: String
        let text: String
        let prompt: String
        let selection: ModelSelection
        var runtimeMode: String?
        var interactionMode: String?
        var error: String?
        var sending = false
        var allowAfterError = false
    }

    var messages: [Message] = []

    func first(in environment: String?, thread: String) -> Message? {
        messages.first { $0.environment == environment && $0.thread == thread }
    }

    func ready(in store: ScuttleStore) -> Message? {
        var visited = Set<String>()
        for message in messages where message.environment == store.activeEnvironmentId {
            guard visited.insert(message.thread).inserted, !message.sending, message.error == nil,
                let item = store.activeWorkspace.threads.first(where: { $0.id == message.thread }),
                !item.status.isRunning, !item.status.isNeedsInput,
                store.liveActivity(for: item.id)?.isActive != true,
                let state = store.threadDetails[item.id], state.streaming == nil,
                let turn = state.detail?.turns.last, turn.status != "running",
                !turn.approvals.contains(where: \.isPending)
            else { continue }
            if case .error = item.status, !message.allowAfterError { continue }
            return message
        }
        return nil
    }

    func retry(_ message: Message) {
        guard let index = messages.firstIndex(where: { $0.id == message.id }) else { return }
        messages[index].error = nil
        messages[index].allowAfterError = true
    }

    func remove(_ message: Message) {
        messages.removeAll { $0.id == message.id }
    }
}

struct QueueDelivery: View {
    let store: ScuttleStore
    @Environment(FollowUpQueue.self) private var queue

    var body: some View {
        Color.clear
            .onChange(of: ready?.id, initial: true) {
                guard let message = ready else { return }
                Task { await deliver(message) }
            }
    }

    private var ready: FollowUpQueue.Message? { queue.ready(in: store) }

    private func deliver(_ message: FollowUpQueue.Message) async {
        guard ready?.id == message.id,
            let index = queue.messages.firstIndex(where: { $0.id == message.id })
        else { return }
        queue.messages[index].sending = true
        do {
            try await store.sendTurn(
                threadId: message.thread, prompt: message.prompt, mode: "queue",
                modelSelection: message.selection,
                runtimeMode: message.runtimeMode, interactionMode: message.interactionMode)
            queue.remove(message)
        } catch {
            guard let index = queue.messages.firstIndex(where: { $0.id == message.id }) else { return }
            queue.messages[index].sending = false
            queue.messages[index].error = FollowUpQueue.uncertainDelivery
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
            if store.activeEnvironmentId == message.environment { await store.openThread(message.thread) }
        }
    }
}
