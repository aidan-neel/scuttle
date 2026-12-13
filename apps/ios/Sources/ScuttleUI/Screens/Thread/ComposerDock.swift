import ScuttleCore
import SwiftUI

/// What the composer's metadata strip shows under the input.
struct ComposerMeta: Equatable {
    let environmentName: String
    let isOnline: Bool
    let branch: String
    let mode: String
    let modelLabel: String
}

struct ModelChoice: Identifiable, Equatable {
    let selection: ModelSelection
    let label: String

    var id: String { "\(selection.providerId)/\(selection.model)" }
}

extension WorkspaceSnapshot {
    var modelChoices: [ModelChoice] {
        providers
            .filter { $0.enabled != false }
            .flatMap { provider in
                (provider.models ?? []).map { model in
                    ModelChoice(
                        selection: ModelSelection(providerId: provider.id, providerKind: provider.kind, model: model.id),
                        label: model.displayName
                    )
                }
            }
    }
}

struct ComposerDock: View {
    @Binding var text: String
    let placeholder: String
    let isRunning: Bool
    let meta: ComposerMeta
    let environments: [LinkedEnvironment]
    let activeEnvironmentId: String?
    let modelChoices: [ModelChoice]
    let onSelectEnvironment: (String) -> Void
    let onManageEnvironments: () -> Void
    let onSelectModel: (ModelChoice) -> Void
    let onSend: () -> Void
    let onStop: () -> Void

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering

    var body: some View {
        VStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 10) {
                input
                HStack(spacing: 10) {
                    attachButton
                    Spacer()
                    if isRunning {
                        stopButton
                    } else {
                        sendButton
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 13)
            .padding(.bottom, 10)
            .liquidGlass(in: RoundedRectangle(cornerRadius: 18, style: .continuous))

            metaStrip
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 4)
    }

    @ViewBuilder
    private var input: some View {
        if isSnapshotRendering {
            Text(text.isEmpty ? placeholder : text)
                .font(.system(size: 15))
                .foregroundStyle(text.isEmpty ? palette.fgFaint : palette.fg)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            TextField(text: $text, prompt: Text(placeholder).foregroundStyle(palette.fgFaint), axis: .vertical) {
                Text(placeholder)
            }
            .font(.system(size: 15))
            .foregroundStyle(palette.fg)
            .lineLimit(1...6)
            .submitLabel(.send)
        }
    }

    private var attachButton: some View {
        Button(action: insertContextMarker) {
            Image(systemName: "plus")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(palette.fgMuted)
                .frame(width: 30, height: 30)
                .background(palette.fg.opacity(0.07), in: Circle())
                .overlay { Circle().strokeBorder(palette.hairline, lineWidth: 0.5) }
        }
        .buttonStyle(PressableStyle(pressedScale: 0.9))
        .accessibilityLabel("Add context")
    }

    private func insertContextMarker() {
        guard !text.hasSuffix("@") else { return }
        text += text.isEmpty || text.hasSuffix(" ") ? "@" : " @"
    }

    private var sendButton: some View {
        let isEmpty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty

        return Button(action: onSend) {
            Image(systemName: "arrow.up")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(palette.onPrimary)
                .frame(width: 32, height: 32)
                .background(palette.primaryFill, in: Circle())
                .opacity(isEmpty ? 0.35 : 1)
        }
        .buttonStyle(PressableStyle(pressedScale: 0.9))
        .disabled(isEmpty)
        .accessibilityLabel("Send")
    }

    private var stopButton: some View {
        Button(action: onStop) {
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(palette.raised)
                .overlay {
                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                        .strokeBorder(palette.edgeStrong, lineWidth: 0.5)
                }
                .overlay {
                    RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                        .fill(palette.danger)
                        .frame(width: 11, height: 11)
                }
                .frame(width: 32, height: 32)
        }
        .buttonStyle(PressableStyle(pressedScale: 0.9))
        .accessibilityLabel("Stop")
    }

    private var metaStrip: some View {
        HStack(spacing: 12) {
            environmentMenu
            HStack(spacing: 4) {
                Image(systemName: "arrow.triangle.branch").font(.system(size: 9.5, weight: .semibold))
                Text(meta.branch)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            HStack(spacing: 4) {
                Image(systemName: "bolt.fill").font(.system(size: 9))
                Text(meta.mode)
            }
            Spacer(minLength: 6)
            modelMenu
        }
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(palette.fgFaint)
        .padding(.horizontal, 10)
    }

    @ViewBuilder
    private var environmentMenu: some View {
        let label = HStack(spacing: 5) {
            Circle()
                .fill(meta.isOnline ? palette.success : palette.fgFaint)
                .frame(width: 5.5, height: 5.5)
            Text(meta.environmentName)
                .foregroundStyle(palette.fgMuted)
                .lineLimit(1)
            Image(systemName: "chevron.down")
                .font(.system(size: 8, weight: .bold))
        }

        if isSnapshotRendering {
            label
        } else {
            Menu {
                ForEach(environments) { env in
                    Button {
                        onSelectEnvironment(env.id)
                    } label: {
                        if env.id == activeEnvironmentId {
                            Label(env.name, systemImage: "checkmark")
                        } else {
                            Text(env.name)
                        }
                    }
                }
                if !environments.isEmpty {
                    Divider()
                }
                Button {
                    onManageEnvironments()
                } label: {
                    Label("Manage environments…", systemImage: "server.rack")
                }
            } label: {
                label
            }
            .menuStyle(.button)
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
            .tint(palette.fgFaint)
            .accessibilityLabel("Switch environment, current \(meta.environmentName)")
        }
    }

    @ViewBuilder
    private var modelMenu: some View {
        let label = HStack(spacing: 4) {
            Text(meta.modelLabel).lineLimit(1)
            Image(systemName: "chevron.down").font(.system(size: 8, weight: .bold))
        }

        if isSnapshotRendering || modelChoices.isEmpty {
            label
        } else {
            Menu {
                ForEach(modelChoices) { choice in
                    Button(choice.label) { onSelectModel(choice) }
                }
            } label: {
                label
            }
            .menuStyle(.button)
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
            .tint(palette.fgFaint)
        }
    }
}
