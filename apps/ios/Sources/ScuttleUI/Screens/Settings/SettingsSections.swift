import ScuttleCore
import SwiftUI

/// Every theme as a miniature window: chrome, sidebar, a message bubble, and its accent.
struct ThemeSwatchPicker: View {
    let selection: ScuttleThemeID
    let onSelect: (ScuttleThemeID) -> Void

    var body: some View {
        HorizontalStrip {
            HStack(alignment: .top, spacing: 10) {
                ForEach(ScuttleThemeID.allCases) { theme in
                    ThemeSwatch(theme: theme, isSelected: theme == selection) { onSelect(theme) }
                }
            }
            .padding(12)
        }
        .mask {
            LinearGradient(
                stops: [
                    .init(color: .black, location: 0),
                    .init(color: .black, location: 0.88),
                    .init(color: .clear, location: 1),
                ],
                startPoint: .leading, endPoint: .trailing)
        }
    }
}

private struct ThemeSwatch: View {
    let theme: ScuttleThemeID
    let isSelected: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let preview = ScuttlePalette.forTheme(theme)
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        Button(action: action) {
            VStack(spacing: 7) {
                HStack(spacing: 0) {
                    preview.panel.frame(width: 16)
                    VStack(alignment: .trailing, spacing: 4) {
                        Capsule().fill(preview.bubble).frame(width: 26, height: 7)
                        Capsule().fill(preview.fg.opacity(0.55)).frame(height: 3)
                        Capsule().fill(preview.fg.opacity(0.3)).frame(height: 3).padding(.trailing, 10)
                        HStack {
                            Circle().fill(preview.accent).frame(width: 5, height: 5)
                            Spacer()
                        }
                    }
                    .padding(6)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .background(preview.canvas)
                }
                .frame(width: 56, height: 72)
                .clipShape(shape)
                .overlay {
                    shape.strokeBorder(isSelected ? palette.accent : palette.edge, lineWidth: isSelected ? 2 : 0.5)
                }
                .overlay(alignment: .bottomTrailing) {
                    if isSelected {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 13))
                            .foregroundStyle(Color.white, palette.accent)
                            .padding(4)
                    }
                }

                Text(theme.displayName)
                    .font(.system(.caption, weight: isSelected ? .semibold : .medium))
                    .foregroundStyle(isSelected ? palette.fg : palette.fgMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(width: 86)
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel("\(theme.displayName) theme")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
