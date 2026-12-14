import SwiftUI

extension View {
    func liquidGlass<S: InsettableShape>(in shape: S, interactive: Bool = true) -> some View {
        modifier(LiquidGlassModifier(shape: shape, interactive: interactive))
    }

    func scuttleRaisedCard(cornerRadius: CGFloat = 10) -> some View {
        modifier(ScuttleRaisedCardModifier(cornerRadius: cornerRadius))
    }

    func scuttlePrimaryButton<S: InsettableShape>(in shape: S) -> some View {
        modifier(ScuttlePrimaryButtonModifier(shape: shape))
    }

    func scuttleRaisedButton<S: InsettableShape>(in shape: S) -> some View {
        modifier(ScuttleRaisedButtonModifier(shape: shape))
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
                shape.fill(.thinMaterial)
                shape.fill(palette.glass.veil)
            }

            shape.strokeBorder(
                LinearGradient(
                    colors: [palette.glass.rimTop, palette.glass.rimBottom],
                    startPoint: .top,
                    endPoint: .bottom
                ),
                lineWidth: 0.75
            )
        }
        .shadow(color: palette.glass.shadow, radius: 10, x: 0, y: 4)
        .shadow(color: Color.black.opacity(palette.isDark ? 0.34 : 0.06), radius: 2, x: 0, y: 1)
    }
}

private struct ScuttlePrimaryButtonModifier<S: InsettableShape>: ViewModifier {
    let shape: S
    @Environment(\.palette) private var palette

    func body(content: Content) -> some View {
        content
            .background {
                ZStack {
                    shape.fill(
                        LinearGradient(
                            colors: [palette.primaryTop, palette.primaryFill],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
                    shape.strokeBorder(
                        LinearGradient(
                            colors: [Color.white.opacity(0.32), Color.white.opacity(0.04)],
                            startPoint: .top,
                            endPoint: .bottom
                        ),
                        lineWidth: 0.75
                    )
                }
            }
            .shadow(color: Color.black.opacity(palette.isDark ? 0.42 : 0.16), radius: 3, x: 0, y: 1.5)
            .shadow(color: palette.primaryFill.opacity(palette.isDark ? 0.28 : 0.18), radius: 7, x: 0, y: 2)
    }
}

private struct ScuttleRaisedButtonModifier<S: InsettableShape>: ViewModifier {
    let shape: S
    @Environment(\.palette) private var palette

    func body(content: Content) -> some View {
        content
            .background {
                ZStack {
                    shape.fill(
                        LinearGradient(
                            colors: [palette.raised, palette.panel],
                            startPoint: .top,
                            endPoint: .bottom
                        )
                    )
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
            .shadow(color: Color.black.opacity(palette.isDark ? 0.42 : 0.08), radius: 3, x: 0, y: 1.5)
            .shadow(color: Color.black.opacity(palette.isDark ? 0.25 : 0.04), radius: 1, x: 0, y: 0.5)
    }
}

struct LiquidGlassPressStyle: ButtonStyle {
    var scale: CGFloat = 0.94

    func makeBody(configuration: Configuration) -> some View {
        LiquidGlassPressBody(configuration: configuration, scale: scale)
    }

    private struct LiquidGlassPressBody: View {
        let configuration: ButtonStyleConfiguration
        let scale: CGFloat

        @Environment(\.palette) private var palette
        @Environment(\.hapticsEnabled) private var hapticsEnabled

        var body: some View {
            configuration.label
                .scaleEffect(configuration.isPressed ? scale : 1)
                .brightness(configuration.isPressed ? (palette.isDark ? 0.12 : -0.06) : 0)
                .saturation(configuration.isPressed ? 1.12 : 1)
                .animation(.spring(response: 0.16, dampingFraction: 0.68), value: configuration.isPressed)
                .onChange(of: configuration.isPressed) { _, pressed in
                    if pressed { Haptics.tap(enabled: hapticsEnabled) }
                }
        }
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
            .shadow(color: Color.black.opacity(palette.isDark ? 0.30 : 0.05), radius: 4, x: 0, y: 2)
    }
}
