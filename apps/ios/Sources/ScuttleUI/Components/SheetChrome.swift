import SwiftUI

struct SheetScaffold<Content: View>: View {
    let title: String
    var subtitle: String?
    var usesActionList = false
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            header
                .padding(.top, 18)
                .background(SheetMeasurement())

            if usesActionList {
                ScuttleActionList { measuredContent }
            } else {
                ScuttleScroll { measuredContent.padding(.bottom, 12) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(palette.sidebar.ignoresSafeArea())
    }

    private var measuredContent: some View {
        content()
            .padding(.horizontal, 16)
            .background(SheetMeasurement())
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.geist(size: 20, weight: .medium))
                    .foregroundStyle(palette.fg)
                    .accessibilityAddTraits(.isHeader)
                if let subtitle {
                    Text(subtitle)
                        .font(.geist(size: 14))
                        .foregroundStyle(palette.fgSubtle)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
            Button {
                dismiss()
            } label: {
                ScuttleIcon(.x, size: 19)
                    .foregroundStyle(palette.fg)
                    .frame(width: 44, height: 44)
                    .scuttleGlass(in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(PressableStyle(pressedScale: 0.9, navigates: true))
            .accessibilityLabel("Close")
        }
        .padding(.leading, 20)
        .padding(.trailing, 14)
        .padding(.bottom, 14)
    }
}

private struct SheetHeight: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value += nextValue()
    }
}

private struct SheetMeasurement: View {
    var body: some View {
        GeometryReader { proxy in
            Color.clear.preference(key: SheetHeight.self, value: proxy.size.height)
        }
    }
}

enum SheetSize {
    case full, fitted, expandable
}

private struct SheetSizing: ViewModifier {
    let size: SheetSize
    @State private var height: CGFloat = 0

    private var detents: Set<PresentationDetent> {
        guard height > 0 else { return [.large] }

        switch size {
        case .full: return [.large]
        case .fitted: return [.height(height)]
        case .expandable: return [.height(height), .large]
        }
    }

    func body(content: Content) -> some View {
        content
            .onPreferenceChange(SheetHeight.self) { height = ceil($0) }
            .presentationDetents(detents)
    }
}

extension View {
    func scuttleSheet(palette: ScuttlePalette, size: SheetSize = .expandable) -> some View {
        environment(\.palette, palette)
            .font(.geist(.body))
            .tint(palette.fg)
            .preferredColorScheme(palette.isDark ? .dark : .light)
            .modifier(SheetSizing(size: size))
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(20)
            .presentationBackground(palette.sidebar)
    }
}
