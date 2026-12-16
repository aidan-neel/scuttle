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
            .background {
                if primary {
                    shape.fill(LinearGradient(
                        colors: [palette.primaryTop, palette.primaryFill],
                        startPoint: .top, endPoint: .bottom))
                        .overlay { shape.strokeBorder(.white.opacity(0.12), lineWidth: 0.75) }
                        .shadow(color: .black.opacity(palette.isDark ? 0.28 : 0.14), radius: 1.5, y: 1)
                } else {
                    shape.fill(palette.panel)
                }
            }
            .overlay {
                if !primary {
                    shape.strokeBorder(palette.edgeStrong, lineWidth: 1)
                }
                shape.fill(primary ? .black.opacity(0.15) : palette.chipFill)
                    .opacity(pressed ? 1 : 0)
                    .allowsHitTesting(false)
            }
            .opacity(enabled ? 1 : 0.42)
    }
}

private struct PanelSurface: View {
    let cornerRadius: CGFloat
    @Environment(\.palette) private var palette

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        shape
            .fill(palette.isDark ? palette.panel : palette.raised)
            .overlay {
                shape.strokeBorder(palette.edge, lineWidth: 1)
            }
            .shadow(color: .black.opacity(palette.isDark ? 0.22 : 0.05), radius: 4, y: 1.5)
    }
}
