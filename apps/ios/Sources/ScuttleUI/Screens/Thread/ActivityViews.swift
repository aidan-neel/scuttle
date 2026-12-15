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
                Circle().fill(palette.warning).frame(width: 7, height: 7)
                Text(approval.title).font(.geist(size: 15, weight: .semibold))
                Spacer(minLength: 0)
                Text("Needs approval").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
            }
            if let description = approval.description {
                Text(description).font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
            }
            if let command = approval.command {
                Button {
                    withAnimation(Motion.gentle) { expanded.toggle() }
                } label: {
                    Text(command)
                        .font(.geist(.footnote, mono: true))
                        .lineLimit(expanded ? nil : 3)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 10).padding(.vertical, 8)
                        .background(
                            palette.isDark ? Color.black.opacity(0.28) : palette.edgeInk.opacity(0.05),
                            in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(PressableStyle(pressedScale: 0.98))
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
                    .buttonStyle(PressableStyle(pressedScale: 0.96))
                }
                if approvals.count > 1 {
                    ActionMenu {
                        ForEach(approvals) { option in
                            Button(option.label) { onRespond(option.id) }
                        }
                    } label: {
                        label(approval.kind == "question" ? "Choose" : "Approve", primary: true, menu: true)
                    }
                    .buttonStyle(PressableStyle(pressedScale: 0.96))
                } else if let option = approvals.first {
                    Button {
                        onRespond(option.id)
                    } label: {
                        label(option.label, primary: true)
                    }
                    .buttonStyle(PressableStyle(pressedScale: 0.96))
                }
            }
        }
        .buttonStyle(.plain).foregroundStyle(palette.fg)
        .padding(12)
        .background(palette.panel, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    private func label(_ title: String, primary: Bool, menu: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: 9, style: .continuous)
        return HStack(spacing: 4) {
            Text(title)
            if menu { ScuttleIcon(.chevronDown, size: 14) }
        }
        .font(.geist(size: 14.5, weight: primary ? .semibold : .medium))
        .foregroundStyle(primary ? palette.onPrimary : palette.fg)
        .frame(maxWidth: .infinity, minHeight: 44)
        .modifier(ApprovalButtonSurface(primary: primary, shape: shape))
        .contentShape(Rectangle())
    }
}

private struct ApprovalButtonSurface: ViewModifier {
    let primary: Bool
    let shape: RoundedRectangle

    @ViewBuilder
    func body(content: Content) -> some View {
        if primary {
            content.scuttlePrimaryButton(in: shape)
        } else {
            content.scuttleRaisedButton(in: shape)
        }
    }
}
