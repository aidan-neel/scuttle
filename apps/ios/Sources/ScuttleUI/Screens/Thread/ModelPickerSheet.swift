import ScuttleCore
import SwiftUI

struct ModelPickerSheet: View {
    let workspace: WorkspaceSnapshot
    let selected: ModelChoice?
    let allowsEffort: Bool
    let onSelect: (ModelChoice, String?) -> Void
    var onOpenProviders: (() -> Void)?

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var providerID: String?
    @State private var chosenEffort: String

    init(
        workspace: WorkspaceSnapshot,
        selected: ModelChoice?,
        effort: String?,
        allowsEffort: Bool = true,
        onSelect: @escaping (ModelChoice, String?) -> Void,
        onOpenProviders: (() -> Void)? = nil
    ) {
        self.workspace = workspace
        self.selected = selected
        self.allowsEffort = allowsEffort
        self.onSelect = onSelect
        self.onOpenProviders = onOpenProviders
        _chosenEffort = State(initialValue: effort ?? selected?.selection.effort ?? "")
    }

    var body: some View {
        let choices = workspace.modelChoices.filter { !prefs.isHiddenModel($0.id) }
        let available = Set(choices.map(\.selection.providerId))
        let providers = workspace.providers.filter { available.contains($0.id) }
        let matches = filtered(choices)
        let favorites = matches.filter { providerID == nil && prefs.isFavoriteModel($0.id) }
        let pinned = Set(favorites.map(\.id))
        let remaining = matches.filter { !pinned.contains($0.id) }
        let groups = Dictionary(grouping: remaining, by: \.selection.providerId)

        SheetScaffold(title: "Model") {
            VStack(alignment: .leading, spacing: 16) {
                searchField
                if providers.count > 1 {
                    providerFilters(providers)
                }

                if matches.isEmpty {
                    emptyState
                } else {
                    if !favorites.isEmpty {
                        providerSection("Favorites", items: favorites)
                    }

                    ForEach(providers) { provider in
                        if let items = groups[provider.id] {
                            providerSection(provider.displayName, items: items)
                        }
                    }
                }
            }
            .foregroundStyle(palette.fg)
        }
    }

    private func filtered(_ choices: [ModelChoice]) -> [ModelChoice] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let names = workspace.providers.filter { $0.displayName.localizedCaseInsensitiveContains(term) }
        let matchingIDs = Set(names.map(\.id))

        return choices.filter { choice in
            let id = choice.selection.providerId
            guard providerID == nil || providerID == id else { return false }

            return term.isEmpty || matchingIDs.contains(id)
                || choice.label.localizedCaseInsensitiveContains(term)
                || choice.selection.model.localizedCaseInsensitiveContains(term)
                || id.localizedCaseInsensitiveContains(term)
        }
    }

    private func providerFilters(_ providers: [ProviderSnapshot]) -> some View {
        HorizontalStrip {
            HStack(spacing: 6) {
                providerFilter(nil)
                ForEach(providers) { provider in providerFilter(provider) }
            }
        }
    }

    private func providerFilter(_ provider: ProviderSnapshot?) -> some View {
        let active = providerID == provider?.id

        return Button {
            providerID = provider?.id
        } label: {
            HStack(spacing: 6) {
                if let provider {
                    ProviderBrandMark(kind: provider.kind, size: 15)
                }
                Text(provider?.displayName ?? "All")
                    .font(.footnote.weight(.medium))
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 34)
            .foregroundStyle(active ? palette.fg : palette.fgMuted)
            .background(active ? palette.raised : palette.chipFill, in: Capsule())
            .overlay { Capsule().strokeBorder(active ? palette.edgeStrong : .clear) }
            .frame(minHeight: 44)
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(palette.fgSubtle)
            TextField("Search models", text: $query, prompt: Text("Search models").foregroundStyle(palette.fgSubtle))
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(palette.fgSubtle)
                }.buttonStyle(PressableStyle())
            }
        }
        .font(.subheadline)
        .padding(.horizontal, 12).frame(minHeight: 40)
        .background(palette.panel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func effortMenu(_ choice: ModelChoice, levels: [String]) -> some View {
        ActionMenu {
            ForEach(levels, id: \.self) { level in
                Button {
                    chosenEffort = level
                    onSelect(choice, level)
                } label: {
                    if chosenEffort == level {
                        Label(ModelChoice.effortLabel(level), systemImage: "checkmark")
                    } else {
                        Text(ModelChoice.effortLabel(level))
                    }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(chosenEffort.isEmpty ? "Effort" : ModelChoice.effortLabel(chosenEffort))
                Image(systemName: "chevron.down").font(.caption2)
            }
            .font(.footnote.weight(.medium))
            .padding(.horizontal, 10)
            .frame(minHeight: 30)
            .background(palette.chipFill, in: Capsule())
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Reasoning effort")
        .accessibilityValue(ModelChoice.effortLabel(chosenEffort))
    }

    private func providerSection(_ title: String, items: [ModelChoice]) -> some View {
        GroupedSection(title: title) {
            ForEach(Array(items.prefix(80).enumerated()), id: \.element.id) { index, choice in
                if index > 0 { Hairline(leadingInset: 14) }
                modelRow(choice)
            }
            if items.count > 80 {
                Hairline(leadingInset: 14)
                Text("Showing 80 of \(items.count) — type to filter")
                    .font(.caption).foregroundStyle(palette.fgSubtle)
                    .padding(.horizontal, 14).padding(.vertical, 10)
            }
        }
    }

    private func modelRow(_ choice: ModelChoice) -> some View {
        let active = selected?.id == choice.id
        let fav = prefs.isFavoriteModel(choice.id)

        return HStack(spacing: 4) {
            Button {
                let nextEffort = active && !chosenEffort.isEmpty ? chosenEffort : choice.defaultEffort
                onSelect(choice, nextEffort)
                dismiss()
            } label: {
                HStack(spacing: 10) {
                    ProviderBrandMark(kind: choice.selection.providerKind, size: 16)
                    Text(choice.label)
                        .font(.subheadline.weight(active ? .semibold : .regular))
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    if active {
                        Image(systemName: "checkmark").font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentText)
                    }
                }
                .padding(.leading, 12)
                .padding(.trailing, 4)
                .frame(minHeight: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(RowButtonStyle())
            .accessibilityAddTraits(active ? .isSelected : [])

            if allowsEffort, active, let levels = choice.efforts, !levels.isEmpty {
                effortMenu(choice, levels: levels)
            }

            Button {
                prefs.toggleFavoriteModel(choice.id)
            } label: {
                Image(systemName: fav ? "star.fill" : "star")
                    .font(.footnote)
                    .foregroundStyle(fav ? palette.warning : palette.fgFaint)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel(fav ? "Remove \(choice.label) from favorites" : "Favorite \(choice.label)")
        }
        .background(active ? palette.accent.opacity(0.1) : Color.clear)
    }

    private var emptyState: some View {
        GroupedSection(title: "No models found") {
            VStack(alignment: .leading, spacing: 10) {
                Text(
                    query.isEmpty
                        ? "No ready providers have models on this machine yet. Enable or sign in to a provider in Settings."
                        : "No models match “\(query)”."
                )
                .font(.footnote).foregroundStyle(palette.fgMuted)
                if let onOpenProviders, query.isEmpty {
                    Button("Open provider settings") {
                        dismiss()
                        onOpenProviders()
                    }
                    .font(.subheadline.weight(.medium)).foregroundStyle(palette.accentText)
                }
            }
            .padding(14)
        }
    }
}
