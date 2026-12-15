import ScuttleCore
import SwiftUI

struct ModelsSettingsView: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var query = ""
    @State private var tiers: ScopedModelTierConfigs?
    @State private var error: String?
    @State private var busy = false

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
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                stackSection
                catalogSection
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.panel.ignoresSafeArea())
        .navigationTitle("Models & Stack")
        .task { await loadTiers() }
    }

    private var stackSection: some View {
        let current = tiers ?? store.activeWorkspace.modelTiers ?? ScopedModelTierConfigs()
        return GroupedSection(title: "Model stack") {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Enable model stack").font(.geist(.subheadline))
                    Text("Route delegated sizes and roles automatically").font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
                }
                Spacer()
                ScuttleSwitch(isOn: current.enabled) {
                    Task { await toggleStack(!current.enabled) }
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)

            Hairline(leadingInset: 14)
            Menu {
                Button("Default") { Task { await saveBudget(nil) } }
                ForEach(["small", "medium", "large", "unlimited"], id: \.self) { level in
                    Button(level.capitalized) { Task { await saveBudget(level) } }
                }
            } label: {
                HStack {
                    Text("Reasoning budget")
                    Spacer()
                    Text((current.global.budget ?? "default").capitalized).foregroundStyle(palette.fgSubtle)
                    ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
                }
                .font(.geist(.subheadline)).padding(.horizontal, 14).frame(minHeight: 46)
            }
            .buttonStyle(PressableStyle(pressedScale: 0.97))

            ForEach(TierSlot.allCases) { slot in
                Hairline(leadingInset: 14)
                tierRow(slot, selection: slot.get(current.global))
            }
        }
    }

    private func tierRow(_ slot: TierSlot, selection: ModelSelection?) -> some View {
        let choices = store.activeWorkspace.modelChoices
        return Menu {
            Button("Unset") { Task { await updateSlot(slot, selection: nil) } }
            ForEach(choices.prefix(60)) { choice in
                Button("\(choice.label) (\(choice.selection.providerId))") {
                    Task { await updateSlot(slot, selection: choice.selection) }
                }
            }
        } label: {
            HStack {
                Text(slot.title)
                Spacer()
                Text(selection.map { "\($0.displayName)" } ?? "Unset")
                    .foregroundStyle(palette.fgSubtle).lineLimit(1)
                ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
            }
            .font(.geist(.subheadline)).padding(.horizontal, 14).frame(minHeight: 44)
        }
        .buttonStyle(PressableStyle(pressedScale: 0.97))
        .disabled(busy)
    }

    private var catalogSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                ScuttleIcon(.search).foregroundStyle(palette.fgSubtle)
                TextField("Search catalog", text: $query).textFieldStyle(.plain).autocorrectionDisabled()
                if !query.isEmpty {
                    Button { query = "" } label: {
                        ScuttleIcon(.xCircleSolid).foregroundStyle(palette.fgSubtle)
                    }.buttonStyle(PressableStyle())
                }
            }
            .font(.geist(.subheadline)).padding(.horizontal, 12).frame(minHeight: 40)
            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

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

    private func loadTiers() async {
        do {
            let client = try await store.environmentClient()
            tiers = try await client.getModelTiers()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func toggleStack(_ enabled: Bool) async {
        busy = true; error = nil; defer { busy = false }
        do {
            tiers = try await store.setModelStackEnabled(enabled)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func saveBudget(_ budget: String?) async {
        busy = true; error = nil; defer { busy = false }
        var config = (tiers ?? store.activeWorkspace.modelTiers ?? ScopedModelTierConfigs()).global
        config.budget = budget
        do {
            tiers = try await store.updateGlobalModelTiers(config)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func updateSlot(_ slot: TierSlot, selection: ModelSelection?) async {
        busy = true; error = nil; defer { busy = false }
        var config = (tiers ?? store.activeWorkspace.modelTiers ?? ScopedModelTierConfigs()).global
        slot.set(&config, selection)
        do {
            tiers = try await store.updateGlobalModelTiers(config)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private enum TierSlot: String, CaseIterable, Identifiable {
    case nano, small, medium, large, xlarge, max, design, coding, debugging, kernel, ml
    var id: String { rawValue }
    var title: String { rawValue.capitalized }

    func get(_ config: ModelTierConfig) -> ModelSelection? {
        switch self {
        case .nano: config.nano
        case .small: config.small
        case .medium: config.medium
        case .large: config.large
        case .xlarge: config.xlarge
        case .max: config.max
        case .design: config.design
        case .coding: config.coding
        case .debugging: config.debugging
        case .kernel: config.kernel
        case .ml: config.ml
        }
    }

    func set(_ config: inout ModelTierConfig, _ value: ModelSelection?) {
        switch self {
        case .nano: config.nano = value
        case .small: config.small = value
        case .medium: config.medium = value
        case .large: config.large = value
        case .xlarge: config.xlarge = value
        case .max: config.max = value
        case .design: config.design = value
        case .coding: config.coding = value
        case .debugging: config.debugging = value
        case .kernel: config.kernel = value
        case .ml: config.ml = value
        }
    }
}
