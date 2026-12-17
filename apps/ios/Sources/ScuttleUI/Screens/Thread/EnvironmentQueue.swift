import ScuttleCore
import SwiftUI

struct EnvironmentQueue: View {
    let store: ScuttleStore
    let threadId: String
    let items: [QueuedTurn]

    @Environment(\.palette) private var palette
    @State private var cancelling: String?
    @State private var error: String?

    var body: some View {
        let pending = items.filter { $0.threadId == threadId && $0.status == "queued" }
            .sorted { $0.position < $1.position }

        if !pending.isEmpty {
            ScrollView {
                VStack(spacing: 4) {
                    ForEach(pending) { item in
                        row(item)
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(height: CGFloat(min(pending.count, 3)) * 42)
            .padding(.top, 6)
            .padding(.bottom, 2)

            if let error {
                Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger)
            }
        }
    }

    private func row(_ item: QueuedTurn) -> some View {
        ComposerNotice {
            let label = item.prompt.isEmpty ? (item.attachments?.first?.name ?? "Attachment") : item.prompt
            Text("Queued · \(label)")
                .foregroundStyle(palette.fgMuted)
                .lineLimit(1)
            Spacer(minLength: 8)
            Button("Cancel") { cancel(item) }
                .foregroundStyle(palette.accentText)
                .disabled(cancelling != nil)
        }
    }

    private func cancel(_ item: QueuedTurn) {
        let environment = store.activeEnvironmentId
        cancelling = item.id
        error = nil
        Task {
            defer { cancelling = nil }
            guard environment == store.activeEnvironmentId else { return }
            do {
                try await store.cancelQueuedTurn(item)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
