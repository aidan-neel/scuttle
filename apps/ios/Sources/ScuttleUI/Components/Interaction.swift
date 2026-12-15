import SwiftUI

struct HorizontalStrip<Content: View>: View {
    @ViewBuilder var content: () -> Content
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        if snapshot {
            content().fixedSize().frame(minWidth: 0, maxWidth: .infinity, alignment: .leading).clipped()
        } else {
            ScrollView(.horizontal, showsIndicators: false, content: content)
        }
    }
}

struct ActionMenu<Content: View, Label: View>: View {
    @ViewBuilder var content: () -> Content
    @ViewBuilder var label: () -> Label
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        if snapshot {
            label()
        } else {
            Menu(content: content, label: label)
                .menuStyle(.button).menuIndicator(.hidden).buttonStyle(MenuPressStyle())
        }
    }
}

struct MenuPressStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduced

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.72 : 1)
            .scaleEffect(configuration.isPressed && !reduced ? 0.96 : 1)
            .animation(.smooth(duration: configuration.isPressed ? 0.16 : 0.32), value: configuration.isPressed)
    }
}

struct ScuttleActionList<Content: View>: View {
    @ViewBuilder var content: () -> Content
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        if snapshot {
            ScuttleScroll { VStack(alignment: .leading, spacing: 0, content: content) }
        } else {
            List {
                content()
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            .listStyle(.plain)
            .environment(\.defaultMinListRowHeight, 0)
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .scrollBounceBehavior(.always, axes: .vertical)
            .contentMargins(.vertical, 0, for: .scrollContent)
        }
    }
}

struct WorkingDot: View {
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var visible = false

    var body: some View {
        Circle().fill(palette.accent).frame(width: 6, height: 6)
            .background {
                if visible && !reduce && !snapshot {
                    PhaseAnimator([false, true]) { phase in
                        Circle().fill(palette.accent.opacity(phase ? 0.24 : 0.08))
                            .frame(width: 10, height: 10)
                    } animation: { _ in
                        .easeInOut(duration: 1.6)
                    }
                }
            }
            .onAppear { visible = true }
            .onDisappear { visible = false }
    }
}
