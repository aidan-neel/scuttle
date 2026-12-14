import SwiftUI

extension View {
    func liquidGlass<S: InsettableShape>(in shape: S) -> some View {
        modifier(LiquidGlassModifier(shape: shape))
    }

    func scuttleRaisedCard(cornerRadius: CGFloat = 8) -> some View {
        modifier(ScuttleRaisedCardModifier(cornerRadius: cornerRadius))
    }
}

private struct LiquidGlassModifier<S: InsettableShape>: ViewModifier {
    let shape: S

    @Environment(\.isSnapshotRendering) private var isSnapshotRendering

    @ViewBuilder
    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            if isSnapshotRendering {
                content.background { CarbonGlass(shape: shape) }
            } else {
                content.glassEffect(.regular, in: shape)
            }
        } else {
            content.background { CarbonGlass(shape: shape) }
        }
        #else
        content.background { CarbonGlass(shape: shape) }
        #endif
    }
}

private struct CarbonGlass<S: InsettableShape>: View {
    let shape: S

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering

    var body: some View {
        ZStack {
            if isSnapshotRendering {
                shape.fill(palette.glass.solidVeil)
            } else {
                shape.fill(.ultraThinMaterial)
                shape.fill(palette.glass.veil)
            }

            shape.strokeBorder(
                LinearGradient(
                    colors: [palette.glass.rimTop, palette.glass.rimBottom],
                    startPoint: .top,
                    endPoint: .bottom
                ),
                lineWidth: 0.5
            )
        }
        .shadow(color: palette.glass.shadow, radius: 8, x: 0, y: 3)
    }
}

private struct ScuttleRaisedCardModifier: ViewModifier {
    let cornerRadius: CGFloat
    @Environment(\.palette) private var palette

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        content
            .background(palette.panel, in: shape)
            .overlay {
                shape.strokeBorder(
                    LinearGradient(
                        colors: [palette.edgeStrong, palette.edge],
                        startPoint: .top,
                        endPoint: .bottom
                    ),
                    lineWidth: 0.75
                )
            }
    }
}
