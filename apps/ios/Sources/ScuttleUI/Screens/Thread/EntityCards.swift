import ScuttleCore
import SwiftUI

struct EntityCards: View {
    let blocks: [MarkdownBlock]
    @Environment(\.entityKeys) private var keys

    var body: some View {
        ForEach(MarkdownInline.references(in: blocks, keys: keys), id: \.self) { target in
            EntityCard(target: target)
                .padding(.top, 8)
        }
    }
}

struct EntityCard: View {
    let target: EntityLink
    @Environment(\.transcriptStore) private var store
    @Environment(\.transcriptEnvironment) private var environment
    @Environment(\.openURL) private var openURL
    @Environment(\.palette) private var palette

    private var connection: EnvironmentConnectionState? {
        guard let id = target.environmentId ?? environment else { return nil }
        return store?.connections[id]
    }

    var body: some View {
        switch target.kind {
        case .issue:
            let issue = connection?.workspace?.issues?.first { $0.id == target.id }
            row(
                key: issue?.key ?? "Issue", title: issue?.title ?? "View issue",
                status: issue?.status, priority: issue?.priority)
        case .thread:
            let worker = connection?.workers.first { $0.childThreadId == target.id }
            let thread = connection?.workspace?.threads.first { $0.id == target.id }
            row(
                key: worker?.key ?? (thread?.worker == nil ? "Thread" : "Worker"),
                title: worker?.title ?? thread?.worker?.title ?? thread?.title ?? "Open conversation",
                status: workerStatus(thread, worker: worker))
        }
    }

    private func workerStatus(_ thread: ThreadItem?, worker: WorkerLink?) -> String? {
        if thread?.status.isNeedsInput == true || worker?.status == "waiting_parent" { return "needs_input" }
        if thread?.status.isRunning == true { return "running" }
        if case .error = thread?.status { return "failed" }
        return worker?.status ?? (thread == nil ? nil : "idle")
    }

    private func row(key: String, title: String, status: String?, priority: String? = nil) -> some View {
        Button {
            if let url = URL(string: target.urlString) { openURL(url) }
        } label: {
            HStack(spacing: 10) {
                summary(key: key, title: title, status: status, priority: priority)

                Spacer(minLength: 0)
                ScuttleIcon(.chevronRight, size: 16).foregroundStyle(palette.fgMuted)
            }
            .padding(12)
            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(palette.edge, lineWidth: 0.5) }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityHint(target.kind == .issue ? "Opens issue details" : "Opens conversation")
    }

    private func summary(key: String, title: String, status: String?, priority: String?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Text(key)
                    .font(.geist(size: 13, weight: .semibold, mono: true))
                    .foregroundStyle(palette.fg)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(palette.chipFill, in: RoundedRectangle(cornerRadius: 6))

                if let status { EntityStatus(status: status, priority: priority) }
            }

            Text(verbatim: title)
                .font(.geist(size: 16, weight: .medium))
                .foregroundStyle(palette.fg)
                .multilineTextAlignment(.leading)
                .lineLimit(2)
        }
    }
}

struct EntityStatus: View {
    let status: String
    let priority: String?
    @Environment(\.palette) private var palette

    private var tint: Color {
        switch status {
        case "completed", "done": palette.success
        case "failed": palette.danger
        case "needs_input", "needs_you", "needs_review", "waiting": palette.warning
        case "running", "in_progress": palette.accentText
        default: palette.fgSubtle
        }
    }

    private var label: String {
        let value = status.replacingOccurrences(of: "_", with: " ")
        if status == "completed" { return "Done" }
        return value.prefix(1).uppercased() + value.dropFirst()
    }

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(tint).frame(width: 8, height: 8).accessibilityHidden(true)
            Text(priority.map { "\(label) · \($0.capitalized) priority" } ?? label)
                .font(.geist(size: 13, weight: .medium))
                .foregroundStyle(palette.fgMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
