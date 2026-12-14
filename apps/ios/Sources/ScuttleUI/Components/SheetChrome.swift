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
        .background(palette.sidebar.ignoresSafeArea())
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(palette.fg)
                    .accessibilityAddTraits(.isHeader)
                if let subtitle {
                    Text(subtitle)
                        .font(.system(size: 14))
                        .foregroundStyle(palette.fgSubtle)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.fg)
                    .frame(width: 44, height: 44)
                    .scuttleGlassControl(in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(PressableStyle(pressedScale: 0.9))
            .accessibilityLabel("Close")
        }
        .padding(.leading, 20)
        .padding(.trailing, 14)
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
            .presentationCornerRadius(20)
            .presentationBackground(palette.sidebar)
    }
}
