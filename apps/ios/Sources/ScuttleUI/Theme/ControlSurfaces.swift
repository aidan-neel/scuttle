import SwiftUI

extension View {
    func scuttleRaisedCard(cornerRadius: CGFloat = 10) -> some View {
        background {
            PanelSurface(cornerRadius: cornerRadius)
        }
    }

    func scuttlePrimaryButton<S: InsettableShape>(in shape: S) -> some View {
        modifier(ButtonSurface(shape: shape, primary: true))
    }

    func scuttleRaisedButton<S: InsettableShape>(in shape: S) -> some View {
        modifier(ButtonSurface(shape: shape, primary: false))
    }
}

private struct ButtonSurface<S: InsettableShape>: ViewModifier {
    let shape: S
    let primary: Bool

    @Environment(\.palette) private var palette
    @Environment(\.isEnabled) private var enabled
    @Environment(\.scuttlePressed) private var pressed

    func body(content: Content) -> some View {
        content
            .background(primary ? palette.primaryFill : palette.panel, in: shape)
            .overlay {
                if !primary {
                    shape.strokeBorder(palette.edgeStrong, lineWidth: 1)
                }
                if pressed {
                    shape.fill(primary ? .black.opacity(0.15) : palette.chipFill)
                        .allowsHitTesting(false)
                }
            }
            .opacity(enabled ? 1 : 0.42)
    }
}

private struct PanelSurface: View {
    let cornerRadius: CGFloat
    @Environment(\.palette) private var palette

    var body: some View {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .fill(palette.panel)
    }
}
