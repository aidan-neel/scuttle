import SwiftUI

struct HorizontalStrip<Content: View>: View {
    @ViewBuilder var content: () -> Content
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        if snapshot {
            content().fixedSize().frame(minWidth: 0, maxWidth: .infinity, alignment: .leading).clipped()
        } else {
            ScrollView(.horizontal, showsIndicators: false, content: content)
        }
    }
}

struct ActionMenu<Content: View, Label: View>: View {
    @ViewBuilder var content: () -> Content
    @ViewBuilder var label: () -> Label
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        if snapshot {
            label()
        } else {
            Menu(content: content, label: label)
                .menuStyle(.button).menuIndicator(.hidden).buttonStyle(.plain)
        }
    }
}

struct SwipeRow<Content: View, Actions: View>: View {
    @ViewBuilder var content: () -> Content
    @ViewBuilder var actions: () -> Actions
    @State private var revealed = false
    @GestureState private var drag: CGFloat = 0

    var body: some View {
        let offset = max(-132, min(0, (revealed ? -132 : 0) + drag))
        ZStack(alignment: .trailing) {
            if offset < 0 {
                HStack(spacing: 0, content: actions)
                    .labelStyle(.iconOnly).frame(width: 132)
                    .background(.primary.opacity(0.06))
                    .simultaneousGesture(TapGesture().onEnded { revealed = false })
            }
            content().offset(x: offset)
        }
        .clipped()
        .simultaneousGesture(
            DragGesture(minimumDistance: 14)
                .updating($drag) { value, state, _ in
                    if abs(value.translation.width) > abs(value.translation.height) * 1.5 {
                        state = value.translation.width
                    }
                }
                .onEnded { value in
                    guard abs(value.translation.width) > abs(value.translation.height) * 1.5 else { return }
                    withAnimation(Motion.snappy) { revealed = value.predictedEndTranslation.width < -48 }
                })
    }
}

struct WorkingDot: View {
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var visible = false

    var body: some View {
        Circle().fill(palette.accent).frame(width: 7, height: 7)
            .background {
                if visible && !reduce && !snapshot {
                    PhaseAnimator([false, true]) { phase in
                        Circle().fill(palette.accent.opacity(phase ? 0.5 : 0.25))
                            .frame(width: 15, height: 15)
                    } animation: { _ in
                        .easeInOut(duration: 1.6)
                    }
                }
            }
            .onAppear { visible = true }
            .onDisappear { visible = false }
    }
}
