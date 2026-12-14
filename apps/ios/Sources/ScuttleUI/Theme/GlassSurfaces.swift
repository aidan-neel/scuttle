import SwiftUI

extension View {
    func scuttleGlass<S: Shape>(in shape: S) -> some View {
        modifier(GlassSurface(shape: shape, isInteractive: false))
    }

    func scuttleGlassControl<S: Shape>(in shape: S) -> some View {
        modifier(GlassSurface(shape: shape, isInteractive: true))
    }
}

struct GlassGroup<Content: View>: View {
    var spacing: CGFloat = 10
    @ViewBuilder var content: () -> Content

    var body: some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, macOS 26.0, *) {
            GlassEffectContainer(spacing: spacing, content: content)
        } else {
            content()
        }
        #else
        content()
        #endif
    }
}

private struct GlassSurface<S: Shape>: ViewModifier {
    let shape: S
    let isInteractive: Bool

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    @ViewBuilder func body(content: Content) -> some View {
        if isSnapshotRendering || reduceTransparency {
            solid(content)
        } else {
            #if compiler(>=6.2)
            if #available(iOS 26.0, macOS 26.0, *) {
                content.glassEffect(isInteractive ? Glass.regular.interactive() : Glass.regular, in: shape)
            } else {
                legacy(content)
            }
            #else
            legacy(content)
            #endif
        }
    }

    @ViewBuilder private func legacy(_ content: Content) -> some View {
        content
            .background {
                shape.fill(.ultraThinMaterial)
                shape.fill(palette.raised.opacity(0.55))
            }
            .overlay { shape.stroke(palette.edgeStrong, lineWidth: 0.5) }
            .shadow(color: .black.opacity(palette.isDark ? 0.28 : 0.08), radius: 14, y: 6)
    }

    private func solid(_ content: Content) -> some View {
        content
            .background(shape.fill(palette.raised))
            .overlay { shape.stroke(palette.edgeStrong, lineWidth: 0.5) }
    }
}
