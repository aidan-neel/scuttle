import SwiftUI

enum SearchScope: String, CaseIterable, Identifiable {
    case all = "All"
    case needsYou = "Needs you"
    case working = "Working"
    case archived = "Archived"

    var id: String { rawValue }
}

struct InboxSearchBar: View {
    @Binding var query: String
    @Binding var scope: SearchScope
    @FocusState.Binding var searchFocused: Bool
    let searching: Bool
    let endSearch: () -> Void
    let present: (ShellSheet) -> Void

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot

    var body: some View {
        VStack(spacing: 6) {
            HStack(spacing: 6) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(palette.fgSubtle)
                    if snapshot {
                        Text("Search bots and threads")
                            .font(.system(size: 15.5))
                            .foregroundStyle(palette.fgSubtle)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    } else {
                        TextField(
                            "Search bots and threads",
                            text: $query,
                            prompt: Text("Search bots and threads").foregroundStyle(palette.fgSubtle)
                        )
                        .font(.system(size: 15.5))
                        .textFieldStyle(.plain)
                        .autocorrectionDisabled()
                        .submitLabel(.search)
                        .focused($searchFocused)
                    }
                    if !query.isEmpty {
                        Button {
                            query = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 15.5))
                                .foregroundStyle(palette.fgSubtle)
                        }
                        .buttonStyle(PressableStyle())
                        .accessibilityLabel("Clear search")
                    }
                }
                .padding(.horizontal, 14)
                .frame(height: 38)
                .background(palette.panel, in: Capsule())

                if searching {
                    Button("Cancel", action: endSearch)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(palette.accentText)
                        .frame(minHeight: 44)
                        .buttonStyle(PressableStyle())
                } else {
                    Menu {
                        Button("New bot", systemImage: "sparkles") { present(.createBot) }
                        Divider()
                        Button("Usage & Limits", systemImage: "chart.xyaxis.line") { present(.usage) }
                        Button("Providers", systemImage: "cpu") { present(.providers) }
                        Button("Environments", systemImage: "desktopcomputer") { present(.environments) }
                        Divider()
                        Button("Settings", systemImage: "gearshape") { present(.settings) }
                    } label: {
                        Image(systemName: "square.grid.2x2")
                            .font(.system(size: 19, weight: .medium))
                            .foregroundStyle(palette.fg)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Workspace menu")
                }
            }
            .padding(.leading, 16)
            .padding(.trailing, 10)

            if searching {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(SearchScope.allCases) { item in
                            let active = scope == item
                            Button {
                                scope = item
                            } label: {
                                Text(item.rawValue)
                                    .font(.system(size: 13, weight: active ? .semibold : .medium))
                                    .foregroundStyle(active ? palette.onPrimary : palette.fgMuted)
                                    .padding(.horizontal, 10)
                                    .frame(height: 32)
                                    .background(
                                        active ? palette.primaryFill : palette.panel,
                                        in: Capsule()
                                    )
                                    .overlay {
                                        if !active {
                                            Capsule().strokeBorder(palette.edge, lineWidth: 0.75)
                                        }
                                    }
                            }
                        }
                        .buttonStyle(PressableStyle())
                    }
                    .padding(.horizontal, 14)
                }
            }
        }
        .padding(.bottom, 6)
    }
}
