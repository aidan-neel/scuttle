import ScuttleCore
import SwiftUI

struct SettingsSheet: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var snapshot
    @State private var notices = false
    @State private var pickingModel = false
    @State private var managingEnvironments = false

    var body: some View {
        Group {
            if snapshot {
                rootContent
            } else {
                NavigationStack {
                    rootContent
                        #if os(iOS)
                        .toolbar(.hidden, for: .navigationBar)
                        #endif
                }
            }
        }
        .sheet(isPresented: $notices) {
            SheetScaffold(title: "Open-source notices") {
                Text("The native app uses ScuttleCore and ScuttleUI. No third-party Swift packages are bundled.")
                    .foregroundStyle(palette.fg)
            }.scuttleSheet(palette: palette)
        }
        .sheet(isPresented: $pickingModel) {
            let choices = store.activeWorkspace.modelChoices
            let preferred = prefs.preferred("model")
            let selected = choices.first { $0.id == preferred } ?? choices.first
            ModelPickerSheet(
                workspace: store.activeWorkspace, selected: selected, effort: nil, allowsEffort: false
            ) { picked, _ in
                prefs["model"] = picked.id
            }
            .environment(prefs)
            .scuttleSheet(palette: palette, size: .full)
        }
        .sheet(isPresented: $managingEnvironments) {
            EnvironmentsSheet(store: store)
                .environment(prefs)
                .scuttleSheet(palette: palette)
        }
    }

    private var rootContent: some View {
        SheetScaffold(title: "Settings") {
            VStack(alignment: .leading, spacing: 20) {
                account
                if !store.environments.isEmpty { workspaceSection }
                GroupedSection(title: "Appearance & Sync") {
                    ThemeSwatchPicker(selection: store.preferences.theme, onSelect: selectTheme)
                    Hairline(leadingInset: 14)
                    row("Active turn send") {
                        ActionMenu {
                            Button("Queue follow-up") {
                                store.updatePreferences { $0.activeTurnDispatch = "queue" }
                            }
                            Button("Steer active turn") {
                                store.updatePreferences { $0.activeTurnDispatch = "steer" }
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Text(store.preferences.activeTurnDispatch == "steer" ? "Steer" : "Queue")
                                    .foregroundStyle(palette.fgSubtle)
                                ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
                            }
                        }
                    }
                    Hairline(leadingInset: 14)
                    row("Turn notifications") {
                        ScuttleSwitch(isOn: store.preferences.notifyOnTurnComplete) {
                            store.updatePreferences { $0.notifyOnTurnComplete.toggle() }
                        }.accessibilityLabel("Turn notifications")
                    }
                    Hairline(leadingInset: 14)
                    navLink("Notifications", detail: store.pushNotificationsEnabled ? "On" : "Off") {
                        NotificationsSettingsView(store: store)
                    }
                    Hairline(leadingInset: 14)
                    row("Haptics") {
                        ScuttleSwitch(isOn: store.preferences.hapticsEnabled) {
                            store.updatePreferences { $0.hapticsEnabled.toggle() }
                            Haptics.selection(enabled: store.preferences.hapticsEnabled)
                        }.accessibilityLabel("Haptics")
                    }
                }
                if !store.environments.isEmpty {
                    defaults
                    GroupedSection(title: "Connection") {
                        row(store.activeEnvironment.map(prefs.name) ?? "Route") {
                            Text(store.activeEnvironment.map { store.routeLabel(for: $0) } ?? "Offline").foregroundStyle(palette.fgSubtle)
                        }
                        Hairline(leadingInset: 14)
                        row("Show performance HUD") {
                            ScuttleSwitch(isOn: store.preferences.showPerfHud) {
                                store.updatePreferences { $0.showPerfHud.toggle() }
                            }.accessibilityLabel("Show performance HUD")
                        }
                    }
                }
                GroupedSection(title: "About") {
                    row("Scuttle for iOS") { Text(version).foregroundStyle(palette.fgSubtle) }
                    Hairline(leadingInset: 14)
                    Button {
                        notices = true
                    } label: {
                        row("Open-source notices") {
                            ScuttleIcon(.chevronRight).foregroundStyle(palette.fgFaint)
                        }
                    }.buttonStyle(RowButtonStyle())
                }
            }
            .foregroundStyle(palette.fg)
        }
        .task { if !snapshot { await store.syncSettingsNow() } }
    }

    private var workspaceSection: some View {
        let ws = store.activeWorkspace
        let catalog = ProviderCatalog(WorkspacePool(store).targets)
        let modelCount = ws.modelChoices.count
        let skillCount = ws.skills?.count ?? 0
        return GroupedSection(title: "Workspace & AI") {
            Button {
                managingEnvironments = true
            } label: {
                row("Environments") {
                    Text("\(store.onlineEnvironmentCount)/\(store.environments.count) online")
                        .foregroundStyle(palette.fgSubtle).lineLimit(1)
                    ScuttleIcon(.chevronRight, size: 14).foregroundStyle(palette.fgFaint)
                }
            }
            .buttonStyle(RowButtonStyle())
            Hairline(leadingInset: 14)
            navLink("Providers", detail: "\(catalog.readyCount)/\(catalog.rows.count) ready") {
                ProvidersSettingsView(store: store)
            }
            Hairline(leadingInset: 14)
            navLink("Models", detail: "\(modelCount) available") {
                ModelsSettingsView(store: store)
            }
            Hairline(leadingInset: 14)
            navLink("Projects", detail: "\(ws.projects.count)") {
                ProjectsSettingsView(store: store)
            }
            Hairline(leadingInset: 14)
            navLink("Skills", detail: skillCount > 0 ? "\(skillCount)" : "View") {
                SkillsSettingsView(store: store)
            }
            Hairline(leadingInset: 14)
            navLink("MCP Servers", detail: "View") {
                McpSettingsView(store: store)
            }
            Hairline(leadingInset: 14)
            navLink("Schedules", detail: "View") {
                SchedulesSettingsView(store: store)
            }
            Hairline(leadingInset: 14)
            navLink("Usage & Limits", detail: "View") {
                UsageSettingsView(store: store)
            }
        }
    }

    private func navLink<Dest: View>(_ title: String, detail: String, @ViewBuilder destination: () -> Dest) -> some View {
        NavigationLink {
            destination().environment(prefs)
        } label: {
            row(title) {
                Text(detail).foregroundStyle(palette.fgSubtle).lineLimit(1)
                ScuttleIcon(.chevronRight, size: 14).foregroundStyle(palette.fgFaint)
            }
        }
        .buttonStyle(RowButtonStyle())
    }

    private var account: some View {
        let info = AccountSummary(auth: store.auth)
        return GroupedSection(title: "Account") {
            HStack(spacing: 12) {
                Text(String(info.name.prefix(1)).uppercased()).frame(width: 32, height: 32)
                    .background(palette.chipFill, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(info.name).font(.geist(.subheadline, weight: .semibold))
                    Text(info.detail).font(.geist(.caption)).foregroundStyle(palette.fgSubtle).lineLimit(1)
                }
                Spacer()
            }.padding(14)
            if case .signedIn = store.auth {
                Hairline(leadingInset: 14)
                Button {
                    Task { await store.syncSettingsNow() }
                } label: {
                    row("Cloud settings sync") {
                        if store.settingsSyncing {
                            ActivitySpinner(size: 11)
                        } else if store.settingsSyncError != nil {
                            Text("Retry").foregroundStyle(palette.accentText)
                        } else if let syncedAt = store.lastSettingsSyncAt {
                            Text("Synced \(Formatting.relativeTime(syncedAt))").foregroundStyle(palette.fgSubtle)
                        } else {
                            Text("Sync now").foregroundStyle(palette.accentText)
                        }
                    }
                }
                .buttonStyle(RowButtonStyle())
                .disabled(store.settingsSyncing)
                Hairline(leadingInset: 14)
                navLink("Global context", detail: "View") {
                    GlobalAgentContextView(store: store)
                }

                if let error = store.settingsSyncError {
                    Text(error)
                        .font(.geist(.footnote))
                        .foregroundStyle(palette.danger)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 14)
                        .padding(.bottom, 12)
                }
            }
            Hairline(leadingInset: 14)
            Button("Sign out") { Task { await store.signOut() } }
                .buttonStyle(SheetActionStyle()).foregroundStyle(palette.danger)
        }
    }

    private var defaults: some View {
        let workspace = store.activeWorkspace
        let choices = workspace.modelChoices
        let preferredModel = prefs.preferred("model")
        let chosenModel = choices.first { $0.id == preferredModel } ?? choices.first
        return GroupedSection(title: "Defaults") {
            Button {
                pickingModel = true
            } label: {
                row("Model") {
                    Text(chosenModel?.label ?? "Unavailable").foregroundStyle(palette.fgSubtle).lineLimit(1)
                    ScuttleIcon(.chevronRight, size: 14).foregroundStyle(palette.fgFaint)
                }
            }
            .buttonStyle(RowButtonStyle())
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
                ScuttleIcon(.chevronDown, size: 14).foregroundStyle(palette.fgFaint)
            }
        }
        .disabled(choices.isEmpty)
    }

    private func row<Content: View>(_ title: String, @ViewBuilder value: () -> Content) -> some View {
        HStack(spacing: 8) {
            Text(title)
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 8)
            value()
        }
        .font(.geist(.subheadline)).padding(.horizontal, 14).frame(minHeight: 46).contentShape(Rectangle())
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
