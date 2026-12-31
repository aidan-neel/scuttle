import ScuttleCore
import SwiftUI

struct NotificationsSettingsView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                GroupedSection(
                    title: "Alerts",
                    footer: "Scuttle alerts you when a bot needs you while the app is running."
                ) {
                    row("Notifications") {
                        ScuttleSwitch(isOn: store.pushNotificationsEnabled) {
                            Task { await store.setPushNotificationsEnabled(!store.pushNotificationsEnabled) }
                        }
                        .accessibilityLabel("Notifications")
                    }
                }

                GroupedSection(
                    title: "Notify me about",
                    footer: "Applies to alerts while the app is running."
                ) {
                    categoryRow("Approvals", field: \.approvals)
                    Hairline(leadingInset: 14)
                    categoryRow("Worker questions", field: \.workerQuestions)
                    Hairline(leadingInset: 14)
                    categoryRow("Needs input", field: \.needsInput)
                    Hairline(leadingInset: 14)
                    categoryRow("Turn completed", field: \.turnCompleted)
                    Hairline(leadingInset: 14)
                    categoryRow("Turn failed", field: \.turnFailed)
                    Hairline(leadingInset: 14)
                    categoryRow("Check-ins", field: \.checkIns)
                }

                if let error = store.pushRegistrationError {
                    Label(error, icon: .dangerCircle)
                        .font(.geist(.footnote))
                        .foregroundStyle(palette.danger)
                        .padding(.horizontal, 6)
                }
            }
            .padding(16)
            .opacity(store.pushNotificationsEnabled ? 1 : 0.65)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Notifications")
    }

    private func categoryRow(
        _ title: String,
        field: WritableKeyPath<PushPreferences, Bool>
    ) -> some View {
        row(title) {
            ScuttleSwitch(isOn: store.pushPreferences[keyPath: field]) {
                Task {
                    await store.updatePushPreferences { preferences in
                        preferences[keyPath: field].toggle()
                    }
                }
            }
            .accessibilityLabel(title)
        }
        .disabled(!store.pushNotificationsEnabled)
    }

    private func row<Content: View>(_ title: String, @ViewBuilder value: () -> Content) -> some View {
        HStack(spacing: 8) {
            Text(title).lineLimit(1)
            Spacer(minLength: 8)
            value()
        }
        .font(.geist(.subheadline))
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
    }
}
