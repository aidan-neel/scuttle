import ScuttleCore
import SwiftUI

enum SendState: Equatable {
    case idle, send, queue, steer, stop, busy
}

struct ComposerCard<Attach: View, Model: View>: View {
    @Binding var draft: String
    @Binding var uploads: [AttachmentUpload]
    let loadingUploads: Bool
    var focused: FocusState<Bool>.Binding
    let placeholder: String
    let send: SendState
    let onSend: () -> Void
    let onStop: () -> Void
    @ViewBuilder var attach: () -> Attach
    @ViewBuilder var model: () -> Model

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.accessibilityReduceMotion) private var reduced

    @State private var measuredHeight: CGFloat?

    var body: some View {
        let isExpanded = focused.wrappedValue || !draft.isEmpty || !uploads.isEmpty || loadingUploads
        let shape = RoundedRectangle(cornerRadius: 28, style: .continuous)
        let resize: Animation? = reduced ? nil : .smooth(duration: 0.26)
        let reveal = Animation.easeOut(duration: 0.16).delay(0.12)
        let hide = Animation.easeOut(duration: 0.10)

        VStack(spacing: 0) {
            if !uploads.isEmpty || loadingUploads {
                AttachmentStrip(uploads: $uploads, loading: loadingUploads)
                    .transition(reduced ? .identity : .opacity.combined(with: .scale(scale: 0.94, anchor: .bottomLeading)))
            }
            ComposerLayout(isExpanded: isExpanded) {
                attach()
                field(isExpanded: isExpanded)
                model()
                    .opacity(isExpanded ? 1 : 0)
                    .allowsHitTesting(isExpanded)
                    .accessibilityHidden(!isExpanded)
                    .animation(reduced ? nil : (isExpanded ? reveal : hide), value: isExpanded)
                SendButton(state: send, onSend: onSend, onStop: onStop)
            }
        }
        .padding(10)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { value in
            withAnimation(measuredHeight == nil ? nil : resize) {
                measuredHeight = value
            }
        }
        .animation(resize, value: isExpanded)
        .animation(resize, value: uploads.count)
        .frame(height: measuredHeight, alignment: .bottom)
        .geometryGroup()
        .clipShape(shape)
        .scuttleGlass(in: shape)
    }

    private func field(isExpanded: Bool) -> some View {
        Group {
            if snapshot {
                Text(draft.isEmpty ? placeholder : draft)
                    .foregroundStyle(draft.isEmpty ? palette.fgSubtle : palette.fg)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                TextField(
                    placeholder, text: $draft,
                    prompt: Text(placeholder).foregroundStyle(palette.fgSubtle),
                    axis: .vertical
                )
                .textFieldStyle(.plain)
                .lineLimit(1...6)
                .focused(focused)
                .tint(palette.accent)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .font(.geist(size: 17.5))
        .foregroundStyle(palette.fg)
        .padding(.horizontal, isExpanded ? 4 : 6)
        .padding(.top, isExpanded ? 9 : 7)
        .padding(.bottom, isExpanded ? 6 : 7)
    }
}

struct ModelCapsule: View {
    let choice: ModelChoice?
    let effort: String?
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let choice {
                    ProviderBrandMark(kind: choice.selection.providerKind, size: 15)
                    Text(choice.label)
                        .foregroundStyle(palette.fg)
                    if let level = effort ?? choice.selection.effort, !level.isEmpty {
                        Text(ModelChoice.effortLabel(level))
                            .foregroundStyle(palette.fgSubtle)
                    }
                } else {
                    Text("Choose model")
                        .foregroundStyle(palette.fgMuted)
                }
            }
            .font(.geist(size: 14.5, weight: .medium))
            .lineLimit(1)
            .padding(.horizontal, 12)
            .frame(minHeight: 36)
            .background(palette.chipFill, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.96))
        .accessibilityLabel(choice.map { "Model: \($0.displayLabel(effort: effort))" } ?? "Choose model")
    }
}

struct ComposerNotice<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        HStack(spacing: 10, content: content)
            .font(.geist(.footnote))
            .buttonStyle(PressableStyle())
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .frame(minHeight: 38)
            .scuttleGlass(in: RoundedRectangle(cornerRadius: 19, style: .continuous))
            .transition(.move(edge: .bottom).combined(with: .opacity))
    }
}

private struct SendButton: View {
    let state: SendState
    let onSend: () -> Void
    let onStop: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: state == .stop ? onStop : onSend) {
            glyph
                .frame(width: 36, height: 36)
                .background {
                    if isFilled {
                        Circle().fill(.clear).scuttlePrimaryButton(in: Circle())
                    } else {
                        Circle().fill(palette.chipFill)
                    }
                }
                .contentShape(Circle().inset(by: -4))
        }
        .buttonStyle(PressableStyle())
        .disabled(state == .idle || state == .busy)
        .accessibilityLabel(spokenLabel)
        .animation(Motion.snappy, value: state)
    }

    private var isFilled: Bool { state == .send || state == .queue || state == .steer || state == .stop }

    @ViewBuilder private var glyph: some View {
        switch state {
        case .busy:
            ActivitySpinner(size: 16, lineWidth: 2, color: palette.fgSubtle)
        case .stop:
            RoundedRectangle(cornerRadius: 3, style: .continuous)
                .fill(palette.onPrimary)
                .frame(width: 12, height: 12)
        case .idle, .send, .queue, .steer:
            ScuttleIcon(.arrowUp)
                .foregroundStyle(isFilled ? palette.onPrimary : palette.fgFaint)
        }
    }

    private var spokenLabel: String {
        switch state {
        case .stop: "Stop"
        case .queue: "Queue"
        case .steer: "Steer"
        case .busy: "Sending"
        case .idle, .send: "Send"
        }
    }
}

private struct ComposerLayout: Layout {
    let isExpanded: Bool
    private let gap: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 360
        return CGSize(width: width, height: plan(width: width, subviews: subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = plan(width: bounds.width, subviews: subviews).frames
        for (subview, frame) in zip(subviews, frames) {
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(frame.size))
        }
    }

    private func plan(width: CGFloat, subviews: Subviews) -> (frames: [CGRect], height: CGFloat) {
        guard subviews.count == 4 else { return ([], 0) }

        let attach = subviews[0].sizeThatFits(.unspecified)
        let send = subviews[3].sizeThatFits(.unspecified)
        let controlHeight = max(attach.height, send.height)
        let modelRoom = max(0, width - attach.width - send.width - gap * 3)
        let model = subviews[2].sizeThatFits(ProposedViewSize(width: modelRoom, height: nil))
        let modelWidth = min(model.width, modelRoom)

        if isExpanded {
            let field = subviews[1].sizeThatFits(ProposedViewSize(width: width, height: nil))
            let rowY = field.height + gap
            let modelY = rowY + (controlHeight - model.height) / 2
            return ([
                CGRect(x: 0, y: rowY, width: attach.width, height: controlHeight),
                CGRect(x: 0, y: 0, width: width, height: field.height),
                CGRect(x: attach.width + gap, y: modelY, width: modelWidth, height: model.height),
                CGRect(x: width - send.width, y: rowY, width: send.width, height: controlHeight),
            ], rowY + controlHeight)
        }

        let fieldWidth = max(0, width - attach.width - send.width - gap * 2)
        let field = subviews[1].sizeThatFits(ProposedViewSize(width: fieldWidth, height: nil))
        let height = max(field.height, controlHeight)
        let controlY = (height - controlHeight) / 2
        return ([
            CGRect(x: 0, y: controlY, width: attach.width, height: controlHeight),
            CGRect(x: attach.width + gap, y: (height - field.height) / 2, width: fieldWidth, height: field.height),
            CGRect(x: attach.width + gap, y: (height - model.height) / 2, width: modelWidth, height: model.height),
            CGRect(x: width - send.width, y: controlY, width: send.width, height: controlHeight),
        ], height)
    }
}
