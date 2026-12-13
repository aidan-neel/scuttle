import ScuttleCore
import SwiftUI

enum ScuttleTab: String, CaseIterable, Identifiable, Sendable {
    case inbox, machines, settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .inbox: "Inbox"
        case .machines: "Machines"
        case .settings: "Settings"
        }
    }

    var systemImage: String {
        switch self {
        case .inbox: "bubble.left.and.bubble.right"
        case .machines: "macmini"
        case .settings: "gearshape"
        }
    }
}

struct FloatingTabBar: View {
    @Binding var selection: ScuttleTab
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @Namespace private var pillSpace

    var body: some View {
        HStack(spacing: 2) {
            ForEach(ScuttleTab.allCases) { tab in
                tabButton(tab)
            }
        }
        .padding(4)
        .liquidGlass(in: Capsule())
    }

    private func tabButton(_ tab: ScuttleTab) -> some View {
        let isSelected = selection == tab

        return Button {
            select(tab)
        } label: {
            VStack(spacing: 3) {
                Image(systemName: tab.systemImage)
                    .font(.system(size: 17, weight: isSelected ? .semibold : .regular))
                    .frame(height: 22)
                    .overlay(alignment: .topTrailing) {
                        if tab == .machines {
                            Circle()
                                .fill(ConnectionTone(store: store).color(in: palette))
                                .frame(width: 5, height: 5)
                                .offset(x: 4, y: 1)
                        }
                    }
                Text(tab.title)
                    .font(.system(size: 10, weight: isSelected ? .semibold : .medium))
            }
            .foregroundStyle(isSelected ? palette.fg : palette.fgFaint)
            .frame(width: 84, height: 50)
            .background {
                if isSelected {
                    Capsule()
                        .fill(palette.fg.opacity(palette.isDark ? 0.1 : 0.07))
                        .matchedGeometryEffect(id: "tab.pill", in: pillSpace)
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tab.title)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func select(_ tab: ScuttleTab) {
        guard tab != selection else { return }

        let started = ContinuousClock.now
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        withAnimation(.spring(response: 0.32, dampingFraction: 0.82)) {
            selection = tab
        }

        Task { @MainActor in
            await Task.yield()
            store.recordUIInteraction("tab.switch", durationMs: (ContinuousClock.now - started).milliseconds)
        }
    }
}
