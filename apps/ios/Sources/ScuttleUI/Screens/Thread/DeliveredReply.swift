import ScuttleCore
import SwiftUI

struct DeliveredReply: View {
    let input: ReplyInput
    let bot: AgentItem?
    let latest: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.palette) private var palette
    @State private var delivery: ReplyDelivery?

    private var current: ReplyInput {
        var value = input
        value.reduced = reduceMotion || snapshot
        return value
    }

    var body: some View {
        let state = delivery ?? ReplyDelivery(current)
        let visible = state.visible
        let typing = state.typing && !snapshot
        let hasReply = typing || !visible.isEmpty

        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(visible.enumerated()), id: \.element.id) { index, message in
                let previous = index > 0 && visible[index - 1].bubble
                let next = index + 1 < visible.count ? visible[index + 1].bubble : typing
                messageView(message, previous: previous, next: next)
                    .modifier(MessageEntrance(index: index, first: state.firstNew, reduced: current.reduced))
                    .padding(.top, spacing(index: index, joined: previous && message.bubble))
            }

            if typing {
                TypingBubble(following: !visible.isEmpty)
                    .id(visible.last?.id)
                    .padding(.top, visible.isEmpty ? 0 : 4)
            }
        }
        .animation(current.reduced ? nil : .spring(duration: 0.24, bounce: 0.08), value: visible.count)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottomLeading) {
            if latest, let bot, hasReply {
                BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 24)
                    .offset(x: -32, y: -4)
                    .accessibilityHidden(true)
            }
        }
        .padding(.leading, bot != nil ? 32 : 0)
        .onChange(of: current, initial: true) {
            if delivery == nil {
                delivery = ReplyDelivery(current)
            } else {
                delivery?.update(current)
            }
        }
        .task(id: state.deadline) {
            guard let deadline = state.deadline else { return }
            try? await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            delivery?.tick(at: max(deadline, .now))
        }
    }

    private func spacing(index: Int, joined: Bool) -> CGFloat {
        if index == 0 { return 0 }
        return bot != nil && joined ? 4 : 10
    }

    @ViewBuilder private func messageView(_ message: ReplyMessage, previous: Bool, next: Bool) -> some View {
        if bot != nil && message.bubble {
            MarkdownBubbleView(
                blocks: message.blocks, source: message.source,
                mergesTop: previous, mergesBottom: next, palette: palette)
                .equatable()
        } else if message.bubble {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(message.blocks) { block in
                    MarkdownBlockView(block: block, inBubble: false, palette: palette)
                        .equatable()
                }
            }
            .messageMenu(message.source)
        } else if let block = message.blocks.first {
            MarkdownBlockView(block: block, inBubble: false, palette: palette)
                .equatable()
        }
    }
}

private struct MessageEntrance: ViewModifier {
    let index: Int
    let first: Int?
    let reduced: Bool
    @State private var arrived = false

    func body(content: Content) -> some View {
        if let first, index >= first, !reduced {
            let delay = min(0.255, 0.085 * Double(index - first))
            content
                .keyframeAnimator(initialValue: 0.0, trigger: arrived) { view, phase in
                    view
                        .opacity(min(1, phase / 1.1))
                        .scaleEffect(0.964 + 0.036 * phase, anchor: .leading)
                        .offset(y: 9 * (1 - phase))
                } keyframes: { _ in
                    LinearKeyframe(0, duration: delay)
                    LinearKeyframe(1.1, duration: 0.238, timingCurve: .bezier(
                        startControlPoint: .init(x: 0.22, y: 0.65), endControlPoint: .init(x: 0.25, y: 1)))
                    LinearKeyframe(1, duration: 0.102, timingCurve: .easeOut)
                }
                .onAppear { arrived = true }
        } else {
            content
        }
    }
}

private struct TypingBubble: View {
    let following: Bool
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var shown = false

    var body: some View {
        HStack(spacing: 5) {
            ForEach(0..<3, id: \.self) { index in
                let dot = RoundedRectangle(cornerRadius: 2.24)
                    .fill(palette.fg.mix(with: palette.primaryFill, by: 0.46))
                    .frame(width: 7, height: 7)
                if reduced {
                    dot
                } else {
                    dot.keyframeAnimator(initialValue: 0.0, repeating: true) { view, phase in
                        view.opacity(0.48 + 0.52 * phase)
                            .rotationEffect(.degrees(14 - 26 * phase))
                            .scaleEffect(0.86 + 0.24 * phase)
                            .offset(y: 1 - 4.5 * phase)
                    } keyframes: { _ in
                        LinearKeyframe(0, duration: 0.14 * Double(index))
                        LinearKeyframe(1, duration: 0.24, timingCurve: .easeInOut)
                        LinearKeyframe(0, duration: 0.28, timingCurve: .easeInOut)
                        LinearKeyframe(0, duration: 0.48 - 0.14 * Double(index))
                    }
                }
            }
        }
        .padding(.horizontal, 15)
        .frame(height: 37)
        .background(palette.bubble, in: UnevenRoundedRectangle(
            topLeadingRadius: following ? 5 : 14, bottomLeadingRadius: 14,
            bottomTrailingRadius: 14, topTrailingRadius: 14))
        .opacity(shown || reduced ? 1 : 0)
        .scaleEffect(shown || reduced ? 1 : 0.8, anchor: .leading)
        .offset(y: shown || reduced ? 0 : 4)
        .onAppear {
            withAnimation(.timingCurve(0.23, 1, 0.32, 1, duration: 0.26).delay(following ? 0.15 : 0)) {
                shown = true
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Typing")
    }
}
