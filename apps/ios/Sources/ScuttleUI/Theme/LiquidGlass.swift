import SwiftUI

extension View {
    /// Liquid Glass for floating chrome only: bars, capsules, the composer dock, and sheets.
    func liquidGlass<S: InsettableShape>(in shape: S) -> some View {
        modifier(LiquidGlassModifier(shape: shape))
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
                content.glassEffect(.regular.interactive(), in: shape)
            }
        } else {
            content.background { CarbonGlass(shape: shape) }
        }
        #else
        content.background { CarbonGlass(shape: shape) }
        #endif
    }
}

/// The pre-iOS 26 stand-in: system material under a calibrated carbon veil, a 0.5pt
/// specular rim that fades from the top edge, and a soft lift shadow.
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

            shape.strokeBorder(rim, lineWidth: 0.5)
        }
        .compositingGroup()
        .shadow(color: palette.glass.shadow, radius: 18, x: 0, y: 8)
        .shadow(color: palette.glass.shadow.opacity(0.5), radius: 2, x: 0, y: 1)
    }

    private var rim: LinearGradient {
        LinearGradient(
            colors: [palette.glass.rimTop, palette.glass.rimBottom],
            startPoint: .top,
            endPoint: .bottom
        )
    }
}
