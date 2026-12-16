import SwiftUI

enum WorkerSwipe {
    static func shouldPop(distance: CGFloat, projected: CGFloat, width: CGFloat) -> Bool {
        distance > 36 && projected > width / 2
    }
}

struct RevealDrawer<Drawer: View, Canvas: View>: View {
    let isOpen: Bool
    let setOpen: (Bool) -> Void
    let didClose: () -> Void
    let canOpen: Bool
    let onBack: () -> Void
    @ViewBuilder var drawer: () -> Drawer
    @ViewBuilder var canvas: (_ width: CGFloat, _ backOffset: CGFloat) -> Canvas

    @Environment(\.palette) private var palette
    @Environment(\.hapticsEnabled) private var hapticsEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @GestureState(resetTransaction: Transaction(animation: Motion.settleDrawer)) private var drag: CGFloat = 0
    @GestureState(resetTransaction: Transaction(animation: Motion.settleDrawer)) private var backOffset: CGFloat = 0

    private let edgeWidth: CGFloat = 28
    private let cornerRadius: CGFloat = 58

    var body: some View {
        GeometryReader { geometry in
            let width = min(geometry.size.width - 48, 380)
            let offset = min(width, max(0, (isOpen ? width : 0) + drag))
            let progress = width > 0 ? offset / width : 0

            ZStack(alignment: .topLeading) {
                drawer()
                    .frame(width: width)
                    .frame(maxHeight: .infinity)
                    .scaleEffect(reduceMotion ? 1 : 0.95 + 0.05 * progress)
                    .modifier(DrawerFade(progress: progress, isOpen: isOpen, didClose: didClose))
                    .allowsHitTesting(isOpen)
                    .accessibilityHidden(!isOpen)

                canvas(geometry.size.width, reduceMotion ? 0 : backOffset)
                    .frame(width: geometry.size.width, height: geometry.size.height)
                    .allowsHitTesting(!isOpen)
                    .accessibilityHidden(isOpen)
                    .overlay { closeCatcher(progress: progress) }
                    .mask {
                        RoundedRectangle(cornerRadius: cornerRadius * progress, style: .continuous)
                            .ignoresSafeArea()
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: cornerRadius * progress, style: .continuous)
                            .stroke(palette.edgeStrong.opacity(progress), lineWidth: 1)
                            .ignoresSafeArea()
                            .allowsHitTesting(false)
                    }
                    .shadow(color: .black.opacity(0.32 * progress), radius: 18, x: -6, y: 0)
                    .offset(x: offset)
                    .simultaneousGesture(dragGesture(width: width, screenWidth: geometry.size.width))
            }
            .transaction(value: drag) { transaction in
                if reduceMotion { transaction.animation = nil }
            }
        }
        .background(palette.sidebar.ignoresSafeArea())
        .onChange(of: isOpen) {
            if isOpen { Keyboard.dismiss() }
        }
    }

    private func closeCatcher(progress: CGFloat) -> some View {
        Rectangle()
            .fill(palette.canvas.opacity(0.64 * progress))
            .ignoresSafeArea()
            .contentShape(Rectangle())
            .onTapGesture { commit(false) }
            .allowsHitTesting(isOpen)
            .accessibilityElement()
            .accessibilityLabel("Close threads")
            .accessibilityAddTraits(.isButton)
            .accessibilityHidden(!isOpen)
            .accessibilityAction { commit(false) }
    }

    private func dragGesture(width: CGFloat, screenWidth: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 8, coordinateSpace: .global)
            .updating($drag) { value, state, _ in
                guard canOpen, isTracking(value) else { return }
                state = value.translation.width
            }
            .updating($backOffset) { value, state, _ in
                guard !canOpen, isTracking(value) else { return }
                state = min(screenWidth, max(0, value.translation.width))
            }
            .onEnded { value in
                guard isTracking(value) else { return }
                if !canOpen {
                    if WorkerSwipe.shouldPop(
                        distance: value.translation.width, projected: value.predictedEndTranslation.width, width: screenWidth
                    ) {
                        onBack()
                    }
                    return
                }

                let landing = (isOpen ? width : 0) + value.predictedEndTranslation.width
                commit(landing > width / 2)
            }
    }

    private func isTracking(_ value: DragGesture.Value) -> Bool {
        let isHorizontal = abs(value.translation.width) > abs(value.translation.height) * 1.2
        return isHorizontal && (isOpen || value.startLocation.x < edgeWidth)
    }

    private func commit(_ open: Bool) {
        guard isOpen != open else { return }
        Haptics.selection(enabled: hapticsEnabled)
        setOpen(open)
    }
}

private struct DrawerFade: ViewModifier, Animatable {
    var progress: CGFloat
    let isOpen: Bool
    let didClose: () -> Void

    nonisolated var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        content
            .opacity(sin(Double(progress) * .pi / 2))
            .onChange(of: !isOpen && progress <= 0.001) { _, hidden in
                if hidden { didClose() }
            }
    }
}
