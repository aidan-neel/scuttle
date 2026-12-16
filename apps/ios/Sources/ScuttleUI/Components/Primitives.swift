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
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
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
            guard !reduceMotion, !isSnapshotRendering else { return }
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
                    .font(.geist(.footnote, weight: .medium))
                    .foregroundStyle(palette.fgSubtle)
                    .padding(.horizontal, 6)
                    .padding(.bottom, 8)
            }

            let cardShape = RoundedRectangle(cornerRadius: 16, style: .continuous)
            VStack(spacing: 0, content: content)
                .background(palette.isDark ? palette.panel : palette.raised)
                .clipShape(cardShape)
                .overlay {
                    cardShape.strokeBorder(palette.edge, lineWidth: 1)
                }
                .shadow(color: .black.opacity(palette.isDark ? 0.22 : 0.05), radius: 5, y: 2)

            if let footer {
                Text(footer)
                    .font(.geist(.caption))
                    .foregroundStyle(palette.fgSubtle)
                    .padding(.horizontal, 6)
                    .padding(.top, 8)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
