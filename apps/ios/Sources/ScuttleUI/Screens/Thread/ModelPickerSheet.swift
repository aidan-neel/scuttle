import ScuttleCore
import SwiftUI

struct ModelPickerSheet: View {
    let store: ScuttleStore
    let selected: ModelChoice?
    let effort: String?
    let onSelect: (ModelChoice, String?) -> Void
    var onOpenProviders: (() -> Void)?

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var chosenEffort: String

    init(
        store: ScuttleStore,
        selected: ModelChoice?,
        effort: String?,
        onSelect: @escaping (ModelChoice, String?) -> Void,
        onOpenProviders: (() -> Void)? = nil
    ) {
        self.store = store
        self.selected = selected
        self.effort = effort
        self.onSelect = onSelect
        self.onOpenProviders = onOpenProviders
        _chosenEffort = State(initialValue: effort ?? selected?.selection.effort ?? "")
    }

    var body: some View {
        SheetScaffold(title: "Model") {
            VStack(alignment: .leading, spacing: 16) {
                searchField
                if let levels = selected?.efforts, !levels.isEmpty {
                    effortStrip(levels)
                }
                if visibleChoices.isEmpty {
                    emptyState
                } else {
                    if !favorites.isEmpty {
                        providerSection("Favorites", items: favorites)
                    }
                    ForEach(grouped, id: \.provider.id) { group in
                        providerSection(group.provider.displayName, items: group.items)
                    }
                }
            }
            .foregroundStyle(palette.fg)
        }
    }

    private var visibleChoices: [ModelChoice] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return store.activeWorkspace.modelChoices.filter { choice in
            guard !prefs.isHiddenModel(choice.id) else { return false }
            if q.isEmpty { return true }
            return choice.label.lowercased().contains(q)
                || choice.selection.model.lowercased().contains(q)
                || choice.selection.providerId.lowercased().contains(q)
        }
    }

    private var favorites: [ModelChoice] {
        visibleChoices.filter { prefs.isFavoriteModel($0.id) }
    }

    private var grouped: [(provider: ProviderSnapshot, items: [ModelChoice])] {
        let byProvider = Dictionary(grouping: visibleChoices, by: \.selection.providerId)
        return store.activeWorkspace.providers.compactMap { provider in
            guard let items = byProvider[provider.id], !items.isEmpty else { return nil }
            return (provider, items)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(palette.fgSubtle)
            TextField("Search models", text: $query)
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(palette.fgSubtle)
                }.buttonStyle(.plain)
            }
        }
        .font(.subheadline)
        .padding(.horizontal, 12).frame(minHeight: 40)
        .background(palette.recessed, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func effortStrip(_ levels: [String]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("EFFORT").font(.caption2.weight(.semibold)).foregroundStyle(palette.fgSubtle).padding(.leading, 4)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    effortPill("Default", value: "")
                    ForEach(levels, id: \.self) { level in
                        effortPill(level.capitalized, value: level)
                    }
                }
            }
        }
    }

    private func effortPill(_ label: String, value: String) -> some View {
        let active = chosenEffort == value
        return Button {
            chosenEffort = value
            if let selected {
                onSelect(selected, value.isEmpty ? nil : value)
            }
        } label: {
            Text(label)
                .font(.footnote.weight(.medium))
                .padding(.horizontal, 12).frame(minHeight: 32)
                .background(active ? palette.primaryFill : palette.chipFill, in: Capsule())
                .foregroundStyle(active ? palette.onPrimary : palette.fg)
        }
        .buttonStyle(.plain)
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
        return HStack(spacing: 10) {
            Button {
                let nextEffort = choice.efforts?.contains(chosenEffort) == true ? chosenEffort : choice.defaultEffort
                onSelect(choice, nextEffort)
                dismiss()
            } label: {
                HStack(spacing: 10) {
                    ProviderBrandMark(kind: choice.selection.providerKind, size: 16)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(choice.label).font(.subheadline.weight(active ? .semibold : .regular)).lineLimit(1)
                        Text(choice.selection.model).font(.caption2.monospaced())
                            .foregroundStyle(palette.fgSubtle).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    if active {
                        Image(systemName: "checkmark").font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentText)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Button {
                prefs.toggleFavoriteModel(choice.id)
                Haptics.selection(enabled: store.preferences.hapticsEnabled)
            } label: {
                Image(systemName: fav ? "star.fill" : "star")
                    .font(.footnote)
                    .foregroundStyle(fav ? palette.warning : palette.fgFaint)
                    .frame(width: 32, height: 32)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(fav ? "Remove favorite" : "Favorite model")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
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
