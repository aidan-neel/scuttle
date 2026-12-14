import SwiftUI

extension View {
    func liquidGlass<S: InsettableShape>(in shape: S, interactive: Bool = true) -> some View {
        modifier(LiquidGlassModifier(shape: shape, interactive: interactive))
    }

    func scuttleRaisedCard(cornerRadius: CGFloat = 8) -> some View {
        modifier(ScuttleRaisedCardModifier(cornerRadius: cornerRadius))
    }
}

struct ScuttleGlassGroup<Content: View>: View {
    var spacing: CGFloat = 10
    @ViewBuilder var content: () -> Content

    @Environment(\.isSnapshotRendering) private var isSnapshotRendering

    var body: some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *), !isSnapshotRendering {
            GlassEffectContainer(spacing: spacing) {
                content()
            }
        } else {
            content()
        }
        #else
        content()
        #endif
    }
}

private struct LiquidGlassModifier<S: InsettableShape>: ViewModifier {
    let shape: S
    let interactive: Bool

    @Environment(\.isSnapshotRendering) private var isSnapshotRendering

    @ViewBuilder
    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            if isSnapshotRendering {
                content.background { CarbonGlass(shape: shape) }
            } else if interactive {
                content.glassEffect(.regular.interactive(), in: shape)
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

struct LiquidGlassPressStyle: ButtonStyle {
    var scale: CGFloat = 0.92

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? scale : 1)
            .brightness(configuration.isPressed ? 0.08 : 0)
            .animation(.spring(response: 0.24, dampingFraction: 0.7), value: configuration.isPressed)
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
