import ScuttleCore
import SwiftUI

struct LoginScreen: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var mode = LoginMode.signIn
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var isBusy = false
    @State private var errorMessage: String?
    @State private var expanded: LoginDisclosure?
    @State private var directURL = ""
    @State private var directLabel = ""
    @State private var connectURL = ""

    var body: some View {
        ScuttleScroll {
            VStack(spacing: 28) {
                header
                panel
                Text("Sessions stay on this device. Machines connect directly or through the Scuttle relay.")
                    .font(.geist(size: 12))
                    .foregroundStyle(palette.fgSubtle)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 24)
            }
            .padding(.horizontal, 20)
            .padding(.top, 36)
            .padding(.bottom, 32)
        }
        .defaultScrollAnchor(formAnchor, for: .sizeChanges)
        .clipped()
        .background(palette.chrome.ignoresSafeArea())
        .onAppear { connectURL = store.preferences.connectURL }
    }

    private var formAnchor: UnitPoint {
        switch expanded {
        case .none: .top
        case .direct: UnitPoint(x: 0.5, y: 0.6)
        case .customServer: UnitPoint(x: 0.5, y: 2 / 3)
        }
    }

    private var header: some View {
        VStack(spacing: 14) {
            ScuttleMarkView(size: 36)
            VStack(spacing: 6) {
                ScuttleWordmark(size: 22)
                Text("Your machines, in your pocket.")
                    .font(.geist(size: 15))
                    .foregroundStyle(palette.fgMuted)
            }
        }
    }

    private var panel: some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)

        return VStack(spacing: 0) {
            VStack(spacing: 12) {
                LoginModeSwitch(mode: $mode)
                credentialFields
                if let errorMessage {
                    Label(errorMessage, icon: .dangerCircle)
                        .font(.geist(size: 13))
                        .foregroundStyle(palette.warning)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button {
                    Task { await submitCredentials() }
                } label: {
                    BusyLabel(title: mode.actionTitle, isBusy: isBusy)
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(!canSubmit)
                .padding(.top, 2)

                OrRule()
                githubSection
            }
            .padding(16)

            Hairline()
            LoginDisclosureRow(disclosure: .direct, expanded: $expanded) { directForm }
            Hairline(leadingInset: 16)
            LoginDisclosureRow(disclosure: .customServer, expanded: $expanded) { customServerForm }
        }
        .background(palette.panel, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }

    @ViewBuilder
    private var credentialFields: some View {
        if mode == .createAccount {
            ScuttleField(placeholder: "Name", text: $name, kind: .name, icon: .user)
        }
        ScuttleField(placeholder: "Email", text: $email, kind: .email, icon: .mail)
        ScuttleField(placeholder: "Password", text: $password, kind: .password, icon: .lock)
    }

    @ViewBuilder
    private var githubSection: some View {
        if case .devicePending(let userCode, let verificationUri, let verificationUriComplete) = store.auth {
            DeviceCodeCard(
                userCode: userCode,
                verificationURL: URL(string: verificationUriComplete) ?? URL(string: verificationUri),
                onCancel: { store.cancelDeviceSignIn() }
            )
        } else {
            Button {
                Task { await startGithub() }
            } label: {
                HStack(spacing: 8) {
                    GitHubMarkView(size: 16)
                    Text("Sign in with GitHub")
                }
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(isBusy)
        }
    }

    private var directForm: some View {
        VStack(spacing: 10) {
            ScuttleField(placeholder: "http://mini.local:4310", text: $directURL, kind: .url, icon: .globe)
            ScuttleField(placeholder: "Label (optional)", text: $directLabel, kind: .name, icon: .tag)
            Button {
                Task { await connectDirect() }
            } label: {
                BusyLabel(title: "Connect", isBusy: isBusy, onSecondary: true)
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(isBusy || directURL.trimmingCharacters(in: .whitespaces).isEmpty)
        }
    }

    private var customServerForm: some View {
        VStack(alignment: .leading, spacing: 10) {
            ScuttleField(placeholder: ConnectClient.defaultBaseURL, text: $connectURL, kind: .url, icon: .servers)
            HStack(spacing: 10) {
                Button("Use default") {
                    connectURL = ConnectClient.defaultBaseURL
                    saveConnectURL()
                }
                .buttonStyle(SecondaryButtonStyle())
                Button("Save") { saveConnectURL() }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(connectURL.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
    }

    private var canSubmit: Bool {
        guard !isBusy else { return false }
        return trimmedEmail.contains("@") && !password.isEmpty
    }

    private var trimmedEmail: String {
        email.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func submitCredentials() async {
        await perform {
            switch mode {
            case .signIn:
                try await store.signInWithPassword(email: trimmedEmail, password: password)
            case .createAccount:
                let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
                try await store.signUpWithPassword(email: trimmedEmail, password: password, name: trimmedName.isEmpty ? nil : trimmedName)
            }
        }
    }

    private func startGithub() async {
        await perform {
            let started = try await store.startGithubDeviceSignIn()
            Clipboard.copy(started.userCode)
        }
    }

    private func connectDirect() async {
        await perform {
            let label = directLabel.trimmingCharacters(in: .whitespacesAndNewlines)
            try await store.connectDirectServer(url: directURL, label: label.isEmpty ? nil : label)
        }
    }

    private func saveConnectURL() {
        let clean = URLNormalization.cleanBase(connectURL)
        guard URL(string: clean)?.host != nil else {
            errorMessage = "Enter a full server URL, such as \(ConnectClient.defaultBaseURL)."
            return
        }
        connectURL = clean
        errorMessage = nil
        store.updatePreferences { $0.connectURL = clean }
        Haptics.success(enabled: store.preferences.hapticsEnabled)
    }

    private func perform(_ work: @MainActor () async throws -> Void) async {
        guard !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            try await work()
            Haptics.success(enabled: store.preferences.hapticsEnabled)
        } catch {
            errorMessage = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}

private struct BusyLabel: View {
    let title: String
    let isBusy: Bool
    var onSecondary = false

    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 8) {
            if isBusy {
                ActivitySpinner(size: 13, lineWidth: 1.8, color: onSecondary ? palette.fg : palette.onPrimary)
            }
            Text(title)
        }
    }
}
