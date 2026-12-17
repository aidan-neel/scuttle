import ScuttleCore
import SwiftUI

struct DeliveredReply: View {
    let input: ReplyInput
    let bubbles: Bool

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

        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(visible.enumerated()), id: \.element.id) { index, message in
                let previous = index > 0 && visible[index - 1].bubble
                let next = index + 1 < visible.count ? visible[index + 1].bubble : typing
                messageView(message, previous: previous, next: next)
                    .transition(.opacity.animation(current.reduced ? nil : .easeOut(duration: 0.21).delay(0.12)))
                    .padding(.top, spacing(index: index, joined: previous && message.bubble))
            }

            EntityCards(blocks: visible.flatMap(\.blocks))

            if typing {
                TypingBubble(following: !visible.isEmpty)
                    .padding(.top, visible.isEmpty ? 0 : 4)
                    .transition(.opacity.animation(current.reduced ? nil : .easeInOut(duration: 0.22)))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: current, initial: true) {
            if delivery == nil {
                delivery = ReplyDelivery(current)
            } else {
                withAnimation(motion) { delivery?.update(current) }
            }
        }
        .task(id: state.deadline) {
            guard let deadline = state.deadline else { return }
            try? await Task.sleep(for: .seconds(max(0, deadline.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            withAnimation(motion) { delivery?.tick(at: max(deadline, .now)) }
        }
    }

    private var motion: Animation? {
        current.reduced ? nil : .smooth(duration: 0.32)
    }

    private func spacing(index: Int, joined: Bool) -> CGFloat {
        if index == 0 { return 0 }
        return bubbles && joined ? 4 : 10
    }

    @ViewBuilder private func messageView(_ message: ReplyMessage, previous: Bool, next: Bool) -> some View {
        if bubbles && message.bubble {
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

private struct TypingBubble: View {
    let following: Bool
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced

    var body: some View {
        TimelineView(.animation(paused: reduced)) { context in
            let time = context.date.timeIntervalSinceReferenceDate

            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { index in
                    let angle = (time - Double(index) * 0.14) * 2 * .pi / 1.06
                    let lift = reduced ? 0.5 : (1 - cos(angle)) / 2

                    RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                        .fill(palette.fg.mix(with: palette.primaryFill, by: 0.46))
                        .frame(width: 7, height: 7)
                        .opacity(0.55 + 0.45 * lift)
                        .scaleEffect(0.88 + 0.16 * lift)
                        .offset(y: 1.5 - 3.5 * lift)
                }
            }
        }
        .padding(.horizontal, 15)
        .frame(height: 37)
        .background(palette.bubble, in: MarkdownBubbleView.shape(top: following, bottom: false))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Typing")
    }
}
