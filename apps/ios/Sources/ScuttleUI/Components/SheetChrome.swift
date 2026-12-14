import SwiftUI

struct SheetScaffold<Content: View>: View {
    let title: String
    var subtitle: String?
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 18)
            header

            ScuttleScroll {
                content()
                    .padding(.horizontal, 16)
                    .padding(.bottom, 24)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(palette.panel.ignoresSafeArea())
    }

    private var header: some View {
        HStack {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(palette.fg)
                if let subtitle {
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(palette.fgSubtle)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer()
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(palette.fgMuted)
                    .frame(width: 32, height: 32)
                    .background(palette.edgeInk.opacity(0.08), in: Circle())
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(PressableStyle(pressedScale: 0.9))
            .accessibilityLabel("Close")
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 14)
    }
}

extension View {
    /// Sheets start a fresh environment on some platforms, so re-apply the palette and the
    /// matching colour scheme, and drop the system background for our own surface.
    func scuttleSheet(palette: ScuttlePalette, detents: Set<PresentationDetent> = [.medium, .large]) -> some View {
        environment(\.palette, palette)
            .preferredColorScheme(palette.isDark ? .dark : .light)
            .presentationDetents(detents)
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(32)
            .presentationBackground(palette.panel)
    }
}
