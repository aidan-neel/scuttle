import ScuttleCore
import SwiftUI

struct NotificationsSettingsView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                GroupedSection(
                    title: "Push notifications",
                    footer: pushFooter
                ) {
                    row("Notifications") {
                        ScuttleSwitch(isOn: store.pushNotificationsEnabled) {
                            Task { await store.setPushNotificationsEnabled(!store.pushNotificationsEnabled) }
                        }
                        .accessibilityLabel("Push notifications")
                    }
                }

                GroupedSection(
                    title: "Notify me about",
                    footer: "Applies to push notifications and live local alerts."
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

    private var pushFooter: String {
        if case .signedIn = store.auth {
            return "Scuttle sends alerts when a bot needs you, even when the app is closed."
        }
        return "Sign in to Scuttle Connect to receive push notifications on this device."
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
