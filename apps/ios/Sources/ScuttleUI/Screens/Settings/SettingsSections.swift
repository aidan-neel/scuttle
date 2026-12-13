import ScuttleCore
import SwiftUI

/// Every theme as a miniature window: chrome, sidebar, a message bubble, and its accent.
struct ThemeSwatchPicker: View {
    let selection: ScuttleThemeID
    let onSelect: (ScuttleThemeID) -> Void

    private let columns = 4

    var body: some View {
        let themes = ScuttleThemeID.allCases
        let rows = stride(from: 0, to: themes.count, by: columns).map { Array(themes[$0..<min($0 + columns, themes.count)]) }

        VStack(alignment: .leading, spacing: 14) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(alignment: .top, spacing: 10) {
                    ForEach(row) { theme in
                        ThemeSwatch(theme: theme, isSelected: theme == selection) { onSelect(theme) }
                    }
                    ForEach(row.count..<columns, id: \.self) { _ in
                        Color.clear.frame(maxWidth: .infinity, minHeight: 1)
                    }
                }
            }
        }
        .padding(14)
    }
}

private struct ThemeSwatch: View {
    let theme: ScuttleThemeID
    let isSelected: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        let preview = ScuttlePalette.forTheme(theme)
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)

        Button(action: action) {
            VStack(spacing: 7) {
                HStack(spacing: 0) {
                    preview.sidebar.frame(width: 16)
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
                .frame(height: 52)
                .clipShape(shape)
                .overlay {
                    shape.strokeBorder(isSelected ? palette.accent : palette.edge, lineWidth: isSelected ? 1.5 : 0.5)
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
                    .font(.system(size: 11, weight: isSelected ? .semibold : .medium))
                    .foregroundStyle(isSelected ? palette.fg : palette.fgMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel("\(theme.displayName) theme")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

struct TelemetryGrid: View {
    let perf: PerfHudSnapshot
    let transport: TransportTelemetry?

    @Environment(\.palette) private var palette

    var body: some View {
        let tiles = metricTiles
        let rows = stride(from: 0, to: tiles.count, by: 3).map { Array(tiles[$0..<min($0 + 3, tiles.count)]) }

        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 {
                    Hairline()
                }
                HStack(spacing: 0) {
                    ForEach(Array(row.enumerated()), id: \.offset) { column, tile in
                        if column > 0 {
                            Rectangle().fill(palette.hairline).frame(width: 0.5)
                        }
                        tileView(tile)
                    }
                    ForEach(row.count..<3, id: \.self) { _ in
                        Rectangle().fill(palette.hairline).frame(width: 0.5)
                        Color.clear.frame(maxWidth: .infinity)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private struct Tile {
        let label: String
        let value: String
    }

    private var metricTiles: [Tile] {
        [
            Tile(label: "p50", value: Formatting.latencyMs(perf.p50InteractionMs)),
            Tile(label: "p95", value: Formatting.latencyMs(perf.p95InteractionMs)),
            Tile(label: "Env switch", value: Formatting.latencyMs(perf.envSwitchMs)),
            Tile(label: "Thread switch", value: Formatting.latencyMs(perf.threadSwitchMs)),
            Tile(label: "Hydration", value: Formatting.latencyMs(perf.cacheHydrationMs)),
            Tile(label: "Cache hit", value: "\(Int((perf.cacheHitRate * 100).rounded()))%"),
            Tile(label: "WS sockets", value: "\(perf.activeWsConnections)"),
            Tile(label: "Route", value: transport?.chipText ?? "—"),
        ]
    }

    private func tileView(_ tile: Tile) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(tile.label)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(palette.fgFaint)
            Text(tile.value)
                .font(.system(size: 16, weight: .semibold, design: .monospaced))
                .foregroundStyle(palette.fg)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct FastBadge: View {
    let isFast: Bool

    @Environment(\.palette) private var palette

    var body: some View {
        let tint = isFast ? palette.success : palette.warning

        Text(isFast ? "< 30ms" : "> 30ms")
            .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
            .foregroundStyle(tint)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(tint.opacity(0.12), in: Capsule())
    }
}
