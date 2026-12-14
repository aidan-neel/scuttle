import ScuttleCore
import SwiftUI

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
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 7) {
                Circle().fill(palette.warning).frame(width: 6.5, height: 6.5)
                Text(approval.title).font(.system(size: 14, weight: .semibold))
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
                        .padding(.horizontal, 10).padding(.vertical, 8)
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
                    .buttonStyle(LiquidGlassPressStyle(scale: 0.96))
                }
                if approvals.count > 1 {
                    ActionMenu {
                        ForEach(approvals) { option in
                            Button(option.label) { onRespond(option.id) }
                        }
                    } label: {
                        label(approval.kind == "question" ? "Choose" : "Approve", primary: true, menu: true)
                    }
                    .buttonStyle(LiquidGlassPressStyle(scale: 0.96))
                } else if let option = approvals.first {
                    Button {
                        onRespond(option.id)
                    } label: {
                        label(option.label, primary: true)
                    }
                    .buttonStyle(LiquidGlassPressStyle(scale: 0.96))
                }
            }
        }
        .buttonStyle(.plain).foregroundStyle(palette.fg)
        .padding(12)
        .background {
            shape.fill(palette.panel)
                .shadow(color: .black.opacity(palette.isDark ? 0.22 : 0.06), radius: 2, y: 1)
        }
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    private func label(_ title: String, primary: Bool, menu: Bool = false) -> some View {
        HStack(spacing: 4) {
            Text(title)
            if menu { Image(systemName: "chevron.down").font(.caption2) }
        }
        .font(.system(size: 13.5, weight: primary ? .semibold : .medium))
        .foregroundStyle(primary ? palette.onPrimary : palette.fg)
        .frame(maxWidth: .infinity, minHeight: 32)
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
        .contentShape(Rectangle().inset(by: -4))
    }
}
