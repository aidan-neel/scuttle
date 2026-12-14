import ScuttleCore
import SwiftUI

enum HeaderLeading {
    case drawer, back
}

struct CanvasHeader<Content: View>: View {
    let leading: HeaderLeading
    let badgeCount: Int
    let onLeading: () -> Void
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            Button(action: onLeading) {
                leadingGlyph
                    .frame(width: 44, height: 44)
                    .scuttleGlassControl(in: Circle())
                    .contentShape(Circle())
                    .overlay(alignment: .topTrailing) { badge }
            }
            .buttonStyle(PressableStyle(pressedScale: 0.92))
            .accessibilityLabel(leading == .back ? "Back" : "Open threads")
            .accessibilityValue(badgeCount > 0 ? "\(badgeCount) need attention" : "")

            content()
        }
        .padding(.horizontal, 14)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity)
        .background {
            LinearGradient(
                stops: [
                    .init(color: palette.canvas, location: 0),
                    .init(color: palette.canvas.opacity(0.88), location: 0.6),
                    .init(color: palette.canvas.opacity(0), location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
            .padding(.bottom, -22)
            .ignoresSafeArea(edges: .top)
            .allowsHitTesting(false)
        }
    }

    @ViewBuilder private var leadingGlyph: some View {
        switch leading {
        case .back:
            Image(systemName: "chevron.left")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(palette.fg)
        case .drawer:
            DrawerGlyph()
        }
    }

    @ViewBuilder private var badge: some View {
        if badgeCount > 0 {
            Text(badgeCount > 99 ? "99+" : "\(badgeCount)")
                .font(.system(size: 11, weight: .bold).monospacedDigit())
                .foregroundStyle(palette.onPrimary)
                .padding(.horizontal, 5)
                .frame(minWidth: 18, minHeight: 18)
                .background(palette.primaryFill, in: Capsule())
                .offset(x: 5, y: -3)
                .accessibilityHidden(true)
        }
    }
}

private struct DrawerGlyph: View {
    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Capsule().frame(width: 18, height: 2)
            Capsule().frame(width: 11, height: 2)
        }
        .foregroundStyle(palette.fg)
        .frame(width: 18, alignment: .leading)
    }
}

struct HeaderTitle: View {
    let title: String
    var bot: AgentItem?
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if let bot {
                    BotIdenticonView(avatar: bot.avatar ?? BotAvatar(), size: 24, mood: .idle)
                }
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(palette.fg)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.98))
        .accessibilityHint("Shows thread actions")
    }
}

struct HeaderActions<Content: View>: View {
    @ViewBuilder var content: () -> Content

    var body: some View {
        HStack(spacing: 0, content: content)
            .padding(.horizontal, 2)
            .frame(height: 44)
            .scuttleGlass(in: Capsule())
    }
}

struct HeaderIconButton: View {
    let systemImage: String
    let label: String
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(palette.fg)
                .frame(width: 42, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.9))
        .accessibilityLabel(label)
    }
}
