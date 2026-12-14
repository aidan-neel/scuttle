import ScuttleCore
import SwiftUI

private enum ToolKind {
    case read, search, fetch, edit, command, workers, other

    init(_ activity: ActivityItem) {
        let label = activity.label.lowercased()
        if label.hasPrefix("fetched ") {
            self = .fetch
            return
        }
        if activity.kind == "search" || label.hasPrefix("searched ") {
            self = .search
            return
        }
        switch activity.kind {
        case "worker", "workers": self = .workers
        case "tool" where label.hasPrefix("worker "): self = .workers
        case "tool" where label.hasPrefix("read "): self = .read
        case "tool" where Self.editPrefixes.contains(where: label.hasPrefix): self = .edit
        case "command": self = .command
        case "read": self = .read
        case "file" where label.hasPrefix("read "): self = .read
        case "edit", "file": self = .edit
        default: self = .other
        }
    }

    static let editPrefixes = ["edited ", "wrote ", "created ", "deleted "]

    var glyph: String {
        switch self {
        case .read: "doc"
        case .search, .fetch: "magnifyingglass"
        case .edit: "pencil"
        case .command: "terminal"
        case .workers: "square.grid.2x2"
        case .other: "wrench.and.screwdriver"
        }
    }
}

private struct ToolGroup: Identifiable {
    let first: ActivityItem
    let kind: ToolKind
    var items: [ActivityItem]
    var id: String { first.id }

    var verb: String {
        switch kind {
        case .read: items.count > 1 ? "Read \(items.count) files" : "Read"
        case .search: items.count > 1 ? "Searched \(items.count) queries" : "Searched"
        case .edit: "Edited"
        case .fetch: "Fetched"
        case .command:
            ["Checked", "Tested", "Built", "Linted", "Formatted"].first { first.label.hasPrefix($0 + " ") } ?? "Ran"
        case .workers: items.count == 1 ? "1 worker" : "\(items.count) workers"
        case .other: first.label
        }
    }

    var object: String {
        guard items.count == 1, kind != .workers, kind != .other else { return "" }
        let label = first.label
        let prefixes = switch kind {
        case .edit: ToolKind.editPrefixes
        default: [verb.lowercased() + " "]
        }
        guard let prefix = prefixes.first(where: label.lowercased().hasPrefix) else { return label }
        return String(label.dropFirst(prefix.count))
    }
}

struct ToolRows: View {
    let activities: [ActivityItem]

    var body: some View {
        VStack(spacing: 2) {
            ForEach(groups) { ToolRow(group: $0) }
        }
    }

    private var groups: [ToolGroup] {
        var result: [ToolGroup] = []
        for item in activities where item.kind != "thinking" {
            let kind = ToolKind(item)
            if [.read, .search, .workers].contains(kind), result.last?.kind == kind {
                result[result.count - 1].items.append(item)
            } else {
                result.append(ToolGroup(first: item, kind: kind, items: [item]))
            }
        }
        return result
    }
}

private struct ToolRow: View {
    let group: ToolGroup

    @Environment(\.palette) private var palette
    @ScaledMetric(relativeTo: .callout) private var bodySize = 14.0
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Button {
                withAnimation(Motion.gentle) { expanded.toggle() }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Image(systemName: group.kind.glyph).font(.footnote).frame(width: 18)
                    Text(group.verb).foregroundStyle(palette.fgMuted)
                    if !group.object.isEmpty {
                        Text(group.object).font(.footnote.monospaced()).foregroundStyle(palette.fg)
                            .truncationMode(group.kind == .command ? .tail : .middle).layoutPriority(-1)
                    }
                    stats
                    Spacer(minLength: 0)
                    result
                    Image(systemName: "chevron.right").font(.system(size: 10)).foregroundStyle(palette.fgFaint)
                        .rotationEffect(.degrees(expanded ? 90 : 0))
                }
                .font(.system(size: bodySize)).lineLimit(1).foregroundStyle(palette.fgSubtle)
                .frame(minHeight: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            if expanded {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(group.items.enumerated()), id: \.element.id) { index, item in
                        if group.kind == .workers {
                            WorkerRow(item: item, index: index)
                        } else {
                            ToolDetail(text: item.detail ?? item.label, kind: group.kind)
                        }
                    }
                }
                .padding(.leading, 28)
            }
        }
    }

    @ViewBuilder private var stats: some View {
        if group.kind == .workers {
            Text("· \(group.items.filter { $0.status == "completed" }.count) done").font(.caption.monospaced())
        } else if group.kind == .edit, let detail = group.first.detail {
            let lines = detail.split(separator: "\n")
            let added = lines.count { $0.hasPrefix("+") && !$0.hasPrefix("+++") }
            let removed = lines.count { $0.hasPrefix("-") && !$0.hasPrefix("---") }
            if added + removed > 0 {
                HStack(spacing: 4) {
                    Text("+\(added)").foregroundStyle(palette.success)
                    Text("−\(removed)").foregroundStyle(palette.danger)
                }.font(.caption.monospaced())
            }
        }
    }

    @ViewBuilder private var result: some View {
        let baselineOffset = bodySize * 0.35
        if group.kind == .workers {
            HStack(spacing: -5) {
                ForEach(0..<min(4, group.items.count), id: \.self) { index in
                    BotIdenticonView(avatar: .worker(at: index), size: 18)
                        .background(palette.panel, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .overlay {
                            RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(palette.canvas, lineWidth: 2)
                        }
                }
            }
            .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + baselineOffset }
        } else {
            let duration = group.items.compactMap(\.durationMs).reduce(0, +)
            if duration > 0 {
                Text(duration < 1000 ? String(format: "%.0fms", duration) : String(format: "%.1fs", duration / 1000))
                    .font(.caption.monospaced())
            }
            if group.items.contains(where: { $0.status == "running" }) {
                ActivitySpinner(size: 10)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + baselineOffset }
            } else {
                let failed = group.items.contains { $0.status == "failed" || $0.status == "error" }
                Image(systemName: failed ? "xmark" : "checkmark").font(.caption.bold())
                    .foregroundStyle(failed ? palette.danger : palette.success)
            }
        }
    }
}

private struct WorkerRow: View {
    let item: ActivityItem
    let index: Int

    var body: some View {
        HStack {
            BotIdenticonView(avatar: .worker(at: index), size: 18)
            Text(item.label).font(.footnote)
            Spacer()
            Text(item.status.capitalized).font(.caption)
        }
        if let output = item.detail { ToolDetail(text: output, kind: .command) }
    }
}

private struct ToolDetail: View {
    let text: String
    let kind: ToolKind
    @State private var all = false
    @Environment(\.palette) private var palette

    var body: some View {
        let lines = text.components(separatedBy: "\n")
        let limit = kind == .command && !all ? 12 : lines.count
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(lines.suffix(limit).enumerated()), id: \.offset) { _, line in
                Text(line).frame(maxWidth: .infinity, alignment: .leading).background(tint(line))
            }
            if lines.count > limit {
                Button("Show all") { all = true }.foregroundStyle(palette.accentText).buttonStyle(.plain)
            }
        }
        .font(.footnote.monospaced()).foregroundStyle(palette.fg)
        .padding(10).background(palette.panel, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .textSelection(.enabled)
    }

    private func tint(_ line: String) -> Color {
        guard kind == .edit else { return .clear }
        if line.hasPrefix("+") { return palette.success.opacity(0.10) }
        if line.hasPrefix("-") { return palette.danger.opacity(0.10) }
        return .clear
    }
}

extension ApprovalOption {
    var isDecline: Bool {
        ["deny", "decline", "reject", "cancel"].contains { id.lowercased().contains($0) }
    }
}

struct ApprovalBanner: View {
    let approval: PendingApproval
    let onRespond: (String) -> Void

    @Environment(\.palette) private var palette
    @State private var expanded = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Circle().fill(palette.warning).frame(width: 7, height: 7)
                Text(approval.title).font(.subheadline.weight(.semibold))
                Spacer(minLength: 0)
                Text("Needs approval").font(.caption).foregroundStyle(palette.fgSubtle)
            }
            if let description = approval.description {
                Text(description).font(.footnote).foregroundStyle(palette.fgMuted)
            }
            if let command = approval.command {
                Button {
                    withAnimation(Motion.gentle) { expanded.toggle() }
                } label: {
                    Text(command).font(.footnote.monospaced()).lineLimit(expanded ? nil : 1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 10).padding(.vertical, 9)
                        .background(
                            palette.isDark ? Color.black.opacity(0.28) : palette.edgeInk.opacity(0.05),
                            in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .simultaneousGesture(LongPressGesture().onEnded { _ in Clipboard.copy(command) })
                .accessibilityAction(named: "Copy command") { Clipboard.copy(command) }
            }
            HStack(spacing: 8) {
                let approvals = approval.options.filter { !$0.isDecline }
                ForEach(approval.options.filter(\.isDecline)) { option in
                    Button {
                        onRespond(option.id)
                    } label: {
                        label(option.label, primary: false)
                    }
                }
                if approvals.count > 1 {
                    ActionMenu {
                        ForEach(approvals) { option in
                            Button(option.label) { onRespond(option.id) }
                        }
                    } label: {
                        label(approval.kind == "question" ? "Choose" : "Approve", primary: true, menu: true)
                    }
                } else if let option = approvals.first {
                    Button {
                        onRespond(option.id)
                    } label: {
                        label(option.label, primary: true)
                    }
                }
            }
        }
        .buttonStyle(.plain).foregroundStyle(palette.fg)
        .padding(14)
        .background {
            shape.fill(palette.panel)
                .shadow(color: .black.opacity(palette.isDark ? 0.22 : 0.06), radius: 2, y: 1)
        }
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    private func label(_ title: String, primary: Bool, menu: Bool = false) -> some View {
        HStack {
            Text(title)
            if menu { Image(systemName: "chevron.down").font(.caption2) }
        }
        .font(.subheadline.weight(primary ? .semibold : .medium))
        .foregroundStyle(primary ? palette.onPrimary : palette.fg)
        .frame(maxWidth: .infinity, minHeight: 36)
        .background {
            let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
            if primary {
                shape.fill(
                    LinearGradient(
                        colors: [palette.primaryTop, palette.primaryFill],
                        startPoint: .top, endPoint: .bottom
                    )
                )
            } else {
                shape.fill(palette.chipFill)
                    .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.75) }
            }
        }
        .contentShape(Rectangle().inset(by: -3))
    }
}
