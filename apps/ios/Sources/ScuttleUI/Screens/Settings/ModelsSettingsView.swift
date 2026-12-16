import ScuttleCore
import SwiftUI

struct ModelsSettingsView: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var query = ""

    private var allModels: [(provider: ProviderSnapshot, choice: ModelChoice)] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return store.activeWorkspace.providers.flatMap { provider in
            (provider.models ?? []).compactMap { model -> (ProviderSnapshot, ModelChoice)? in
                let choice = ModelChoice(
                    selection: ModelSelection(
                        providerId: provider.id, providerKind: provider.kind, model: model.id,
                        effort: model.defaultEffort ?? provider.defaultEffort),
                    label: model.displayName, efforts: model.efforts, defaultEffort: model.defaultEffort)
                if !q.isEmpty,
                    !choice.label.lowercased().contains(q),
                    !choice.selection.model.lowercased().contains(q),
                    !provider.displayName.lowercased().contains(q)
                {
                    return nil
                }
                return (provider, choice)
            }
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                catalogSection
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Models")
    }

    private var catalogSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                ScuttleIcon(.search).foregroundStyle(palette.fgSubtle)
                TextField("Search catalog", text: $query).textFieldStyle(.plain).autocorrectionDisabled()
                if !query.isEmpty {
                    Button { query = "" } label: {
                        ScuttleIcon(.xCircleSolid).foregroundStyle(palette.fgSubtle)
                    }.buttonStyle(PressableStyle())
                }
            }
            .font(.geist(.subheadline)).padding(.horizontal, 12).frame(minHeight: 42)
            .background(palette.isDark ? palette.panel : palette.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(palette.edge, lineWidth: 1)
            }

            GroupedSection(title: "Model catalog (\(allModels.count))") {
                if allModels.isEmpty {
                    Text("No models found. Check provider status in Settings → Providers.")
                        .font(.geist(.subheadline)).foregroundStyle(palette.fgSubtle).padding(14)
                } else {
                    ForEach(Array(allModels.prefix(80).enumerated()), id: \.element.choice.id) { idx, entry in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        catalogRow(entry.provider, entry.choice)
                    }
                    if allModels.count > 80 {
                        Hairline(leadingInset: 14)
                        Text("Showing 80 of \(allModels.count) — type to filter")
                            .font(.geist(.caption)).foregroundStyle(palette.fgSubtle).padding(14)
                    }
                }
            }
        }
    }

    private func catalogRow(_ provider: ProviderSnapshot, _ choice: ModelChoice) -> some View {
        let fav = prefs.isFavoriteModel(choice.id)
        let hidden = prefs.isHiddenModel(choice.id)
        return HStack(spacing: 10) {
            ProviderBrandMark(kind: provider.kind, size: 16)
            VStack(alignment: .leading, spacing: 2) {
                Text(choice.label).font(.geist(.subheadline)).opacity(hidden ? 0.45 : 1).lineLimit(1)
                Text("\(provider.displayName) · \(choice.selection.model)")
                    .font(.geist(.caption2, mono: true)).foregroundStyle(palette.fgSubtle).lineLimit(1)
            }
            Spacer(minLength: 0)
            Button {
                prefs.toggleFavoriteModel(choice.id)
            } label: {
                ScuttleIcon(fav ? .starSolid : .star)
                    .foregroundStyle(fav ? palette.warning : palette.fgFaint).frame(width: 32, height: 32)
            }
            .buttonStyle(PressableStyle())
            Button {
                prefs.toggleHiddenModel(choice.id)
            } label: {
                ScuttleIcon(hidden ? .eyeOff : .eye)
                    .foregroundStyle(hidden ? palette.fgFaint : palette.fgSubtle).frame(width: 32, height: 32)
            }
            .buttonStyle(PressableStyle())
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }
}
