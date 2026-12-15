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
            VStack(alignment: .leading, spacing: 10) {
                VStack(spacing: 4) {
                    searchField
                    Hairline()
                    if providers.count > 1 {
                        providerFilters(providers)
                        Hairline()
                    }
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
            HStack(spacing: 2) {
                providerFilter(nil)
                ForEach(providers) { provider in providerFilter(provider) }
            }
        }
    }

    private func providerFilter(_ provider: ProviderSnapshot?) -> some View {
        let active = providerID == provider?.id

        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)

        return Button {
            providerID = provider?.id
        } label: {
            HStack(spacing: 6) {
                if let provider {
                    ProviderBrandMark(kind: provider.kind, size: 16)
                }
                Text(provider?.displayName ?? "All")
                    .font(.geist(size: 14, weight: active ? .medium : .regular))
            }
            .padding(.horizontal, 10)
            .frame(minWidth: 44, minHeight: 32)
            .foregroundStyle(active ? palette.fg : palette.fgMuted)
            .background(active ? palette.chipFill : .clear, in: shape)
            .overlay { shape.strokeBorder(active ? palette.edge : .clear, lineWidth: 0.5) }
            .frame(minHeight: 44)
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            ScuttleIcon(.search, size: 18).foregroundStyle(palette.fgSubtle)
            TextField("Search models", text: $query, prompt: Text("Search models").foregroundStyle(palette.fgSubtle))
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
            if !query.isEmpty {
                Button { query = "" } label: {
                    ScuttleIcon(.x, size: 17).foregroundStyle(palette.fgMuted).frame(width: 44, height: 44)
                }.buttonStyle(PressableStyle())
            }
        }
        .font(.geist(size: 16))
        .padding(.leading, 10)
        .frame(minHeight: 44)
    }

    private func effortMenu(_ choice: ModelChoice, levels: [String]) -> some View {
        ActionMenu {
            ForEach(levels, id: \.self) { level in
                Button {
                    chosenEffort = level
                    onSelect(choice, level)
                } label: {
                    if chosenEffort == level {
                        Label(ModelChoice.effortLabel(level), icon: .check)
                    } else {
                        Text(ModelChoice.effortLabel(level))
                    }
                }
            }
        } label: {
            HStack(spacing: 5) {
                Text(chosenEffort.isEmpty ? "Effort" : ModelChoice.effortLabel(chosenEffort))
                ScuttleIcon(.chevronDown, size: 13)
            }
            .font(.geist(size: 13, weight: .medium))
            .foregroundStyle(palette.fgMuted)
            .fixedSize()
            .padding(.horizontal, 8)
            .frame(minHeight: 28)
            .scuttleRaisedButton(in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Reasoning effort")
        .accessibilityValue(ModelChoice.effortLabel(chosenEffort))
    }

    private func providerSection(_ title: String, items: [ModelChoice]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.geist(size: 13, weight: .medium))
                .foregroundStyle(palette.fgMuted)
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                .accessibilityAddTraits(.isHeader)

            ForEach(items.prefix(80), id: \.id, content: modelRow)
            if items.count > 80 {
                Hairline(leadingInset: 14)
                Text("Showing 80 of \(items.count) — type to filter")
                    .font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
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
                    ProviderBrandMark(kind: choice.selection.providerKind, size: 18)
                    Text(choice.label)
                        .font(.geist(size: 16, weight: active ? .medium : .regular))
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 0)
                    if active {
                        ScuttleIcon(.check, size: 16)
                            .foregroundStyle(palette.fg)
                    }
                }
                .padding(.leading, 10)
                .padding(.trailing, 4)
                .frame(minHeight: 46)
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
                ScuttleIcon(fav ? .starSolid : .star, size: 17)
                    .foregroundStyle(fav ? palette.warning : palette.fgFaint)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel(fav ? "Remove \(choice.label) from favorites" : "Favorite \(choice.label)")
        }
        .background(active ? palette.chipFill : .clear, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(
                query.isEmpty
                    ? "No ready providers have models on this machine yet. Enable or sign in to a provider in Settings."
                    : "No models match “\(query)”."
            )
            .font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
            if let onOpenProviders, query.isEmpty {
                Button("Open provider settings") {
                    dismiss()
                    onOpenProviders()
                }
                .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
            }
        }
        .padding(10)
    }
}
