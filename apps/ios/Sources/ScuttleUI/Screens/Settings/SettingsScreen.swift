import ScuttleCore
import SwiftUI

struct SettingsScreen: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var isSwitcherPresented = false

    var body: some View {
        ScuttleScroll {
            VStack(alignment: .leading, spacing: 26) {
                Text("Settings")
                    .font(.system(size: 28, weight: .bold))
                    .foregroundStyle(palette.fg)
                    .padding(.horizontal, 4)

                accountSection
                GroupedSection(title: "Appearance") {
                    ThemeSwatchPicker(selection: store.preferences.theme, onSelect: selectTheme)
                }
                preferencesSection
                latencySection
                versionFooter
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 130)
        }
        .background(palette.canvas.ignoresSafeArea())
        .safeAreaInset(edge: .top, spacing: 0) {
            ChromeTopBar {
                EnvironmentCapsule(store: store) { isSwitcherPresented = true }
            } trailing: {
                EmptyView()
            }
        }
        .sheet(isPresented: $isSwitcherPresented) {
            EnvironmentSwitcherSheet(store: store)
                .scuttleSheet(palette: palette)
        }
    }

    private var accountSection: some View {
        GroupedSection(title: "Account") {
            HStack(spacing: 12) {
                Text(account.initials)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.fg)
                    .frame(width: 40, height: 40)
                    .background(palette.raised, in: Circle())
                    .overlay { Circle().strokeBorder(palette.edge, lineWidth: 0.5) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(account.name)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(palette.fg)
                    Text(account.detail)
                        .font(.system(size: 13))
                        .foregroundStyle(palette.fgMuted)
                        .lineLimit(1)
                }
                Spacer()
            }
            .padding(14)

            Hairline(leadingInset: 14)
            valueRow(label: account.serverLabel, value: account.server)
            Hairline(leadingInset: 14)

            Button {
                Task { await store.signOut() }
            } label: {
                Text("Sign Out")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 46)
            }
            .buttonStyle(RowButtonStyle())
        }
    }

    private var preferencesSection: some View {
        GroupedSection(title: "Preferences") {
            switchRow(title: "Haptics", detail: "Taps and confirmations", isOn: store.preferences.hapticsEnabled) {
                store.updatePreferences { $0.hapticsEnabled.toggle() }
                Haptics.selection(enabled: store.preferences.hapticsEnabled)
            }
            Hairline(leadingInset: 14)
            switchRow(title: "Performance HUD", detail: "Live interaction latency over the app", isOn: store.preferences.showPerfHud) {
                withAnimation(Motion.snappy) {
                    store.updatePreferences { $0.showPerfHud.toggle() }
                }
            }
        }
    }

    private var latencySection: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Latency & Transport")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(palette.fgFaint)
                Spacer()
                FastBadge(isFast: (store.perf.p95InteractionMs ?? 0) < 30)
            }
            .padding(.horizontal, 6)

            GroupedSection {
                TelemetryGrid(perf: store.perf, transport: store.activeConnection?.transport)
            }
        }
    }

    private var versionFooter: some View {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String

        return HStack(spacing: 8) {
            ScuttleMarkView(size: 14, color: palette.fgFaint)
            Text(version.map { "Scuttle for iOS · \($0)" } ?? "Scuttle for iOS")
                .font(.system(size: 12))
                .foregroundStyle(palette.fgFaint)
        }
        .frame(maxWidth: .infinity)
    }

    private func valueRow(label: String, value: String) -> some View {
        HStack(spacing: 12) {
            Text(label)
                .font(.system(size: 15))
                .foregroundStyle(palette.fg)
            Spacer(minLength: 12)
            Text(value)
                .font(.system(size: 12.5, design: .monospaced))
                .foregroundStyle(palette.fgFaint)
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
    }

    private func switchRow(title: String, detail: String, isOn: Bool, action: @escaping () -> Void) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 15))
                    .foregroundStyle(palette.fg)
                Text(detail)
                    .font(.system(size: 12))
                    .foregroundStyle(palette.fgFaint)
            }
            Spacer()
            ScuttleSwitch(isOn: isOn, action: action)
                .accessibilityLabel(title)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    private func selectTheme(_ theme: ScuttleThemeID) {
        guard theme != store.preferences.theme else { return }

        let started = ContinuousClock.now
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        withAnimation(.easeInOut(duration: 0.25)) {
            store.updatePreferences { $0.theme = theme }
        }
        store.recordUIInteraction("theme.switch", durationMs: (ContinuousClock.now - started).milliseconds)
    }

    private var account: AccountSummary {
        AccountSummary(auth: store.auth, connectURL: store.preferences.connectURL)
    }
}

private struct AccountSummary {
    let name: String
    let detail: String
    let serverLabel: String
    let server: String

    init(auth: AuthState, connectURL: String) {
        switch auth {
        case .signedIn(let user, _, let url):
            name = user.displayName
            detail = user.email ?? "@\(user.login)"
            serverLabel = "Connect"
            server = Self.host(url)
        case .directOnly(let directURL, let label):
            name = label
            detail = "Direct connection, no account"
            serverLabel = "Server"
            server = Self.host(directURL)
        case .hydrating, .signedOut, .devicePending:
            name = "Signed out"
            detail = "Sign in to sync machines"
            serverLabel = "Connect"
            server = Self.host(connectURL)
        }
    }

    var initials: String {
        let letters = name.split(separator: " ").prefix(2).compactMap(\.first)
        return letters.isEmpty ? "?" : String(letters).uppercased()
    }

    private static func host(_ url: String) -> String {
        URL(string: url)?.host ?? url
    }
}
