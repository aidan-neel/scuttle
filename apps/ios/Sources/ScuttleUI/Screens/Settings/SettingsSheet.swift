import ScuttleCore
import SwiftUI

struct SettingsSheet: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var notices = false

    var body: some View {
        SheetScaffold(title: "Settings") {
            VStack(alignment: .leading, spacing: 20) {
                account
                GroupedSection(title: "Appearance") {
                    ThemeSwatchPicker(selection: store.preferences.theme, onSelect: selectTheme)
                    Hairline(leadingInset: 14)
                    row("Haptics") {
                        ScuttleSwitch(isOn: store.preferences.hapticsEnabled) {
                            store.updatePreferences { $0.hapticsEnabled.toggle() }
                            Haptics.selection(enabled: store.preferences.hapticsEnabled)
                        }.accessibilityLabel("Haptics")
                    }
                }
                defaults
                GroupedSection(title: "Connection") {
                    row(store.activeEnvironment.map(prefs.name) ?? "Route") {
                        Text(store.activeConnection?.transport.chipText ?? "Offline").foregroundStyle(palette.fgSubtle)
                    }
                    Hairline(leadingInset: 14)
                    row("Show performance HUD") {
                        ScuttleSwitch(isOn: store.preferences.showPerfHud) {
                            store.updatePreferences { $0.showPerfHud.toggle() }
                        }.accessibilityLabel("Show performance HUD")
                    }
                }
                GroupedSection(title: "About") {
                    row("Scuttle for iOS") { Text(version).foregroundStyle(palette.fgSubtle) }
                    Hairline(leadingInset: 14)
                    Button {
                        notices = true
                    } label: {
                        row("Open-source notices") {
                            Image(systemName: "chevron.right").foregroundStyle(palette.fgFaint)
                        }
                    }.buttonStyle(RowButtonStyle())
                }
            }
            .foregroundStyle(palette.fg)
        }
        .sheet(isPresented: $notices) {
            SheetScaffold(title: "Open-source notices") {
                Text("The native app uses ScuttleCore and ScuttleUI. No third-party Swift packages are bundled.")
                    .foregroundStyle(palette.fg)
            }.scuttleSheet(palette: palette)
        }
    }

    private var account: some View {
        let info = AccountSummary(auth: store.auth)
        return GroupedSection(title: "Account") {
            HStack(spacing: 12) {
                Text(String(info.name.prefix(1)).uppercased()).frame(width: 32, height: 32)
                    .background(palette.chipFill, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(info.name).font(.subheadline.weight(.semibold))
                    Text(info.detail).font(.caption).foregroundStyle(palette.fgSubtle).lineLimit(1)
                }
                Spacer()
            }.padding(14)
            Hairline(leadingInset: 14)
            Button("Sign out") { Task { await store.signOut() } }
                .buttonStyle(SheetActionStyle()).foregroundStyle(palette.danger)
        }
    }

    private var defaults: some View {
        let workspace = store.activeWorkspace
        let choices = workspace.modelChoices
        return GroupedSection(title: "Defaults") {
            selection("Model", key: "model", choices: choices.map { ($0.id, $0.label) })
            Hairline(leadingInset: 14)
            selection("Mode", key: "mode", choices: ComposerMode.allCases.map { ($0.rawValue, $0.rawValue) })
            Hairline(leadingInset: 14)
            selection("Project", key: "project", choices: workspace.localThreadProjects.map { ($0.id, $0.name) })
        }
    }

    private func selection(_ title: String, key: String, choices: [(id: String, label: String)]) -> some View {
        let preferred = prefs.preferred(key)
        let chosen = choices.first { $0.id == preferred } ?? choices.first
        return ActionMenu {
            ForEach(choices, id: \.id) { choice in
                Button(choice.label) { prefs[key] = choice.id }
            }
        } label: {
            row(title) {
                Text(chosen?.label ?? "Unavailable").foregroundStyle(palette.fgSubtle).lineLimit(1)
                Image(systemName: "chevron.down").font(.caption2).foregroundStyle(palette.fgFaint)
            }
        }
        .disabled(choices.isEmpty)
    }

    private func row<Content: View>(_ title: String, @ViewBuilder value: () -> Content) -> some View {
        HStack(spacing: 6) {
            Text(title)
            Spacer()
            value()
        }
        .font(.subheadline).padding(.horizontal, 14).frame(minHeight: 46).contentShape(Rectangle())
    }

    private var version: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        return [version, build.map { "Build \($0)" }].compactMap { $0 }.joined(separator: " · ")
    }

    private func selectTheme(_ theme: ScuttleThemeID) {
        guard theme != store.preferences.theme else { return }
        let started = ContinuousClock.now
        Haptics.selection(enabled: store.preferences.hapticsEnabled)
        withAnimation(.easeInOut(duration: 0.25)) { store.updatePreferences { $0.theme = theme } }
        store.recordUIInteraction("theme.switch", durationMs: (ContinuousClock.now - started).milliseconds)
    }
}

struct AccountSummary {
    let name: String
    let detail: String

    init(auth: AuthState) {
        switch auth {
        case .signedIn(let user, _, _):
            name = user.displayName
            detail = user.email ?? "@\(user.login)"
        case .directOnly(_, let label):
            name = label
            detail = "Direct connection"
        default:
            name = "Signed out"
            detail = "Sign in to sync machines"
        }
    }
}
