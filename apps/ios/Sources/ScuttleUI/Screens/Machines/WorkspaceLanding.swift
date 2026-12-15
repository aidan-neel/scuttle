import ScuttleCore
import SwiftUI

enum WorkspaceLanding {
    case workspace, checking, setup, failed

    @MainActor init(_ store: ScuttleStore) {
        if !store.environments.isEmpty {
            self = .workspace
        } else if store.environmentsError != nil {
            self = .failed
        } else {
            self = store.discoveringEnvironments ? .checking : .setup
        }
    }
}

struct ComputerSetup: View {
    let store: ScuttleStore
    let landing: WorkspaceLanding
    let present: (ShellSheet) -> Void

    @Environment(\.palette) private var palette
    @State private var checking = false
    @State private var checked = false

    private var signedIn: Bool {
        if case .signedIn = store.auth { return true }
        return false
    }

    private var title: String {
        if landing == .failed { return "Can’t reach Scuttle Connect" }
        return checked ? "No computers found yet" : "Connect your computer"
    }

    var body: some View {
        ScrollView {
            Group {
                if landing == .checking {
                    ActivitySpinner(size: 20, color: palette.fgMuted)
                        .accessibilityLabel("Looking for computers")
                } else {
                    VStack(spacing: 16) {
                        ScuttleMarkView(size: 44, color: palette.fg)
                            .accessibilityHidden(true)
                        instructions
                        actions
                    }
                }
            }
            .animation(.easeInOut(duration: 0.22), value: landing == .checking)
            .multilineTextAlignment(.center)
            .frame(maxWidth: 340)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .defaultScrollAnchor(.center, for: .alignment)
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack {
                Button { present(.settings) } label: {
                    ScuttleIcon(.cog, size: 21)
                        .frame(width: 44, height: 44)
                        .scuttleGlass(in: Circle())
                        .contentShape(Circle())
                }
                .buttonStyle(PressableStyle(navigates: true))
                .accessibilityLabel("Settings")
                Spacer()
            }
            .padding(.horizontal, 14)
            .padding(.top, 4)
        }
        .foregroundStyle(palette.fg)
        .background(palette.canvas.ignoresSafeArea())
    }

    private var instructions: some View {
        VStack(spacing: 10) {
            Text(title)
                .contentTransition(.opacity)
                .animation(.easeInOut(duration: 0.18), value: title)
                .font(.geist(size: 25, weight: .medium))
                .tracking(-0.5)
                .accessibilityAddTraits(.isHeader)
            Group {
                if landing == .failed {
                    Text("We couldn’t check for linked computers. Check your internet connection and try again.")
                } else if signedIn {
                    Text("Sign in to Scuttle on your computer with this account. Your bots and threads will appear here.")
                } else {
                    Text("Enter the address of your Scuttle server to open your workspace.")
                }
            }
            .font(.geist(size: 15))
            .foregroundStyle(palette.fgMuted)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var actions: some View {
        VStack(spacing: 8) {
            if signedIn {
                Button {
                    Task { await checkForComputers() }
                } label: {
                    HStack(spacing: 8) {
                        if checking {
                            ActivitySpinner(size: 15, color: palette.onPrimary)
                        }
                        Text(checking ? "Checking…" : "Check again")
                    }
                }
                .buttonStyle(PrimaryButtonStyle())
                .allowsHitTesting(!checking)
                .animation(.easeInOut(duration: 0.16), value: checking)

                Button { present(.pair) } label: {
                    Text("Enter pairing code")
                        .font(.geist(size: 15, weight: .semibold))
                        .frame(maxWidth: .infinity, minHeight: 46)
                        .scuttleRaisedButton(in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(PressableStyle(pressedScale: 0.97, navigates: true))
            }

            Button { present(.direct) } label: {
                Text("Use server URL")
                    .font(.geist(size: 15, weight: .medium))
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(PressableStyle(pressedScale: 0.97, navigates: true))
        }
        .frame(maxWidth: 280)
        .padding(.top, 8)
    }

    private func checkForComputers() async {
        guard !checking else { return }
        checking = true
        await store.refreshEnvironments(background: true)
        checking = false
        checked = true
    }
}
