import SwiftUI

enum SearchScope: String, CaseIterable, Identifiable {
    case all = "All"
    case needsYou = "Needs you"
    case working = "Working"
    case archived = "Archived"

    var id: String { rawValue }
}

struct DrawerDock: View {
    @Binding var query: String
    @Binding var scope: SearchScope
    @FocusState.Binding var searchFocused: Bool
    let isSearching: Bool
    let endSearch: () -> Void
    let openSettings: () -> Void
    let compose: () -> Void

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @Environment(\.accessibilityReduceMotion) private var reduced

    private let controlHeight: CGFloat = 48

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if isSearching {
                filters.transition(.move(edge: .bottom).combined(with: .opacity))
            }

            GlassGroup(spacing: 10) {
                HStack(spacing: 10) {
                    if !isSearching {
                        circleButton(.cog, label: "Settings", action: openSettings)
                            .transition(.scale(scale: 0.6).combined(with: .opacity))
                    }
                    field
                    if isSearching {
                        circleButton(.x, label: "Cancel search", action: endSearch)
                            .transition(.scale(scale: 0.6).combined(with: .opacity))
                    } else {
                        composeButton.transition(.scale(scale: 0.6).combined(with: .opacity))
                    }
                }
            }
            .padding(.horizontal, 16)
        }
        .padding(.top, 10)
        .padding(.bottom, 6)
        .background {
            fade
            if isSearching { palette.sidebar }
        }
        .animation(reduced ? nil : Motion.snappy, value: isSearching)
    }

    private var field: some View {
        HStack(spacing: 8) {
            if snapshot {
                Text(query.isEmpty ? "Search" : query)
                    .foregroundStyle(query.isEmpty ? palette.fgSubtle : palette.fg)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                TextField("Search", text: $query, prompt: Text("Search").foregroundStyle(palette.fgSubtle))
                    .textFieldStyle(.plain)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .focused($searchFocused)
            }
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    ScuttleIcon(.xCircleSolid, size: 21)
                        .foregroundStyle(palette.fgSubtle)
                        .frame(width: 32, height: controlHeight)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel("Clear search")
            }
        }
        .font(.geist(size: 17.5))
        .padding(.leading, 18)
        .padding(.trailing, query.isEmpty ? 18 : 8)
        .frame(height: controlHeight)
        .scuttleGlass(in: Capsule())
    }

    private func circleButton(_ icon: MynaIcon, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ScuttleIcon(icon, size: 23)
                .foregroundStyle(palette.fg)
                .frame(width: controlHeight, height: controlHeight)
                .scuttleGlass(in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.92, navigates: true))
        .accessibilityLabel(label)
    }

    private var composeButton: some View {
        Button(action: compose) {
            ScuttleIcon(.editOne, size: 23)
                .foregroundStyle(palette.onPrimary)
                .frame(width: controlHeight, height: controlHeight)
                .scuttlePrimaryButton(in: Circle())
                .shadow(color: .black.opacity(palette.isDark ? 0.3 : 0.12), radius: 12, y: 5)
                .contentShape(Circle())
        }
        .buttonStyle(PressableStyle(pressedScale: 0.92, navigates: true))
        .accessibilityLabel("New thread")
    }

    private var filters: some View {
        ViewThatFits(in: .horizontal) {
            scopeRow(compact: false)
            HorizontalStrip { scopeRow(compact: true) }
        }
    }

    private func scopeRow(compact: Bool) -> some View {
        HStack(spacing: compact ? 6 : 8) {
            ForEach(SearchScope.allCases) { item in
                scopeChip(item, compact: compact)
            }
        }
        .padding(.horizontal, 16)
    }

    private func scopeChip(_ item: SearchScope, compact: Bool) -> some View {
        let isActive = scope == item
        return Button {
            scope = item
        } label: {
            Text(item.rawValue)
                .font(.geist(size: 15.5, weight: .medium))
                .foregroundStyle(isActive ? palette.onPrimary : palette.fg)
                .padding(.horizontal, compact ? 8 : 14)
                .frame(minWidth: 44, minHeight: 36)
                .background {
                    if isActive { Capsule().fill(palette.primaryFill) }
                }
                .scuttleGlass(in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(isActive ? .isSelected : [])
    }

    private var fade: some View {
        LinearGradient(
            stops: [
                .init(color: palette.sidebar.opacity(0), location: 0),
                .init(color: palette.sidebar.opacity(0.9), location: 0.45),
                .init(color: palette.sidebar, location: 1),
            ],
            startPoint: .top, endPoint: .bottom
        )
        .padding(.top, -24)
        .ignoresSafeArea(edges: .bottom)
        .allowsHitTesting(false)
    }
}
