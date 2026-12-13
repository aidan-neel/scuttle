import SwiftUI

/// The shared frame for every sheet: grabber, a title row with a quiet close button, and
/// content on the panel surface.
struct SheetScaffold<Content: View>: View {
    let title: String
    var subtitle: String?
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            Capsule()
                .fill(palette.fg.opacity(0.18))
                .frame(width: 36, height: 5)
                .padding(.top, 8)

            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.system(size: 20, weight: .semibold))
                        .foregroundStyle(palette.fg)
                    if let subtitle {
                        Text(subtitle)
                            .font(.system(size: 13))
                            .foregroundStyle(palette.fgMuted)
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
                        .frame(width: 30, height: 30)
                        .background(palette.fg.opacity(0.08), in: Circle())
                }
                .buttonStyle(PressableStyle(pressedScale: 0.9))
                .accessibilityLabel("Close")
            }
            .padding(.horizontal, 20)
            .padding(.top, 14)
            .padding(.bottom, 16)

            ScuttleScroll {
                content()
                    .padding(.horizontal, 20)
                    .padding(.bottom, 24)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(palette.panel.ignoresSafeArea())
    }
}

extension View {
    /// Sheets start a fresh environment on some platforms, so re-apply the palette and the
    /// matching colour scheme, and drop the system background for our own surface.
    func scuttleSheet(palette: ScuttlePalette, detents: Set<PresentationDetent> = [.medium, .large]) -> some View {
        environment(\.palette, palette)
            .preferredColorScheme(palette.isDark ? .dark : .light)
            .presentationDetents(detents)
            .presentationDragIndicator(.hidden)
            .presentationCornerRadius(24)
            .presentationBackground(palette.panel)
    }
}
