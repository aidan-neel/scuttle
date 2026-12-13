import SwiftUI

struct Hairline: View {
    var leadingInset: CGFloat = 0

    @Environment(\.palette) private var palette

    var body: some View {
        Rectangle()
            .fill(palette.hairline)
            .frame(height: 0.5)
            .padding(.leading, leadingInset)
    }
}

struct SectionHeader<Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: () -> Trailing

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(palette.fgSubtle)
            Spacer(minLength: 0)
            trailing()
        }
        .padding(.horizontal, 20)
        .padding(.top, 18)
        .padding(.bottom, 6)
    }
}

extension SectionHeader where Trailing == EmptyView {
    init(title: String) {
        self.init(title: title) { EmptyView() }
    }
}

struct StatusDot: View {
    let color: Color
    var size: CGFloat = 6

    var body: some View {
        Circle()
            .fill(color)
            .frame(width: size, height: size)
            .overlay {
                Circle()
                    .fill(color.opacity(0.28))
                    .frame(width: size + 5, height: size + 5)
            }
            .frame(width: size + 5, height: size + 5)
    }
}

/// A thin progress arc that spins while work runs; it holds still in snapshots, where
/// there is no animation clock.
struct ActivitySpinner: View {
    var size: CGFloat = 12
    var lineWidth: CGFloat = 1.6
    var color: Color?

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @State private var isSpinning = false

    var body: some View {
        let tint = color ?? palette.accent

        ZStack {
            Circle()
                .stroke(tint.opacity(0.22), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: 0.32)
                .stroke(tint, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(isSpinning ? 360 : -40))
        }
        .frame(width: size, height: size)
        .onAppear {
            guard !isSnapshotRendering else { return }
            withAnimation(.linear(duration: 0.9).repeatForever(autoreverses: false)) {
                isSpinning = true
            }
        }
        .accessibilityLabel("Working")
    }
}

struct GroupedSection<Content: View>: View {
    var title: String?
    var footer: String?
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title {
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.fgSubtle)
                    .padding(.horizontal, 6)
                    .padding(.bottom, 8)
            }

            VStack(spacing: 0, content: content)
                .background(palette.grouped, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(palette.edge, lineWidth: 0.5)
                }

            if let footer {
                Text(footer)
                    .font(.system(size: 12))
                    .foregroundStyle(palette.fgSubtle)
                    .padding(.horizontal, 6)
                    .padding(.top, 8)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

struct ChipLabel: View {
    let text: String
    var systemImage: String?
    var tint: Color?

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 4) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 9, weight: .semibold))
            }
            Text(text)
                .font(.system(size: 11, weight: .medium).monospacedDigit())
        }
        .foregroundStyle(tint ?? palette.fgMuted)
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background((tint ?? palette.fg).opacity(0.08), in: Capsule())
        .overlay {
            Capsule().strokeBorder((tint ?? palette.fg).opacity(0.1), lineWidth: 0.5)
        }
    }
}
