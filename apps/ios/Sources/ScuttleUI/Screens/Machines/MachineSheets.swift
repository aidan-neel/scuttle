import ScuttleCore
import SwiftUI

struct EnvironmentSwitcherSheet: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var nestedSheet: NestedAction?

    private enum NestedAction: String, Identifiable {
        case pair, directURL
        var id: String { rawValue }
    }

    var body: some View {
        SheetScaffold(title: "Switch environment", subtitle: "Threads and bots follow the machine you pick.") {
            VStack(alignment: .leading, spacing: 14) {
                GroupedSection {
                    ForEach(Array(store.environments.enumerated()), id: \.element.id) { index, environment in
                        if index > 0 {
                            Hairline(leadingInset: 62)
                        }
                        Button {
                            select(environment)
                        } label: {
                            MachineRow(
                                environment: environment,
                                transport: store.connections[environment.id]?.transport,
                                isActive: environment.id == store.activeEnvironmentId
                            )
                        }
                        .buttonStyle(RowButtonStyle())
                    }
                }

                HStack(spacing: 8) {
                    ActionPill(title: "Pair Machine", systemImage: "link") { nestedSheet = .pair }
                    ActionPill(title: "Direct URL", systemImage: "network") { nestedSheet = .directURL }
                    Spacer(minLength: 0)
                }
            }
        }
        .sheet(item: $nestedSheet) { action in
            Group {
                switch action {
                case .pair: PairMachineSheet(store: store)
                case .directURL: AddDirectURLSheet(store: store)
                }
            }
            .scuttleSheet(palette: palette, detents: [.large])
        }
    }

    private func select(_ environment: LinkedEnvironment) {
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        dismiss()
        guard environment.id != store.activeEnvironmentId else { return }

        let started = ContinuousClock.now
        Task {
            await store.selectEnvironment(environment.id)
            store.recordUIInteraction("env.switch.tap", durationMs: (ContinuousClock.now - started).milliseconds)
        }
    }
}

struct PairMachineSheet: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @State private var code = ""
    @State private var name = ""
    @State private var isBusy = false
    @State private var errorMessage: String?

    var body: some View {
        SheetScaffold(title: "Pair a machine", subtitle: "Run scuttle pair on the computer, then enter the 8-character code it prints.") {
            VStack(spacing: 14) {
                codeInput
                ScuttleField(placeholder: "Name (optional)", text: $name, kind: .name, systemImage: "tag")

                if let errorMessage {
                    Label(errorMessage, systemImage: "exclamationmark.circle")
                        .font(.system(size: 13))
                        .foregroundStyle(palette.warning)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                Button {
                    Task { await pair() }
                } label: {
                    Text(isBusy ? "Pairing…" : "Pair Machine")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(!isComplete || isBusy)
            }
        }
    }

    private var isComplete: Bool {
        code.count == 9
    }

    @ViewBuilder
    private var codeInput: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        let font = Font.system(size: 30, weight: .semibold, design: .monospaced)

        Group {
            if isSnapshotRendering {
                Text(code.isEmpty ? "XXXX-XXXX" : code)
                    .foregroundStyle(code.isEmpty ? palette.fgFaint.opacity(0.6) : palette.fg)
            } else {
                TextField(text: $code, prompt: Text("XXXX-XXXX").foregroundStyle(palette.fgFaint.opacity(0.6))) {
                    Text("Pairing code")
                }
                .foregroundStyle(palette.fg)
                .multilineTextAlignment(.center)
                .autocorrectionDisabled()
                .onChange(of: code) { _, newValue in
                    let normalized = URLNormalization.normalizePairingCode(newValue)
                    if normalized != newValue { code = normalized }
                }
                #if os(iOS)
                .textInputAutocapitalization(.characters)
                .keyboardType(.asciiCapable)
                #endif
            }
        }
        .font(font)
        .tracking(4)
        .frame(maxWidth: .infinity, minHeight: 76)
        .background(palette.recessed, in: shape)
        .overlay { shape.strokeBorder(isComplete ? palette.accent : palette.edge, lineWidth: isComplete ? 1 : 0.5) }
    }

    private func pair() async {
        guard !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
            let environment = try await store.approvePairing(code: code, name: trimmedName.isEmpty ? nil : trimmedName)
            Haptics.success(enabled: store.preferences.hapticsEnabled)
            dismiss()
            await store.selectEnvironment(environment.id)
        } catch {
            errorMessage = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}

struct AddDirectURLSheet: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @Environment(\.dismiss) private var dismiss
    @State private var url = ""
    @State private var label = ""
    @State private var isBusy = false
    @State private var errorMessage: String?

    var body: some View {
        SheetScaffold(title: "Direct URL", subtitle: "Reach a Scuttle server on your LAN or tailnet without the relay.") {
            VStack(spacing: 12) {
                ScuttleField(placeholder: "http://mini.local:4310", text: $url, kind: .url, systemImage: "network")
                ScuttleField(placeholder: "Label (optional)", text: $label, kind: .name, systemImage: "tag")

                if let errorMessage {
                    Label(errorMessage, systemImage: "exclamationmark.circle")
                        .font(.system(size: 13))
                        .foregroundStyle(palette.warning)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                Button {
                    Task { await connect() }
                } label: {
                    Text(isBusy ? "Connecting…" : "Connect")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(url.trimmingCharacters(in: .whitespaces).isEmpty || isBusy)

                Text("Tailscale names such as mini.tailnet.ts.net work too.")
                    .font(.system(size: 12))
                    .foregroundStyle(palette.fgFaint)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func connect() async {
        guard !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let trimmedLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
            try await store.connectDirectServer(url: url, label: trimmedLabel.isEmpty ? nil : trimmedLabel)
            Haptics.success(enabled: store.preferences.hapticsEnabled)
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}
