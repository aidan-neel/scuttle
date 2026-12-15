import SwiftUI

enum LoginMode: CaseIterable, Sendable {
    case signIn, createAccount

    var title: String {
        switch self {
        case .signIn: "Sign in"
        case .createAccount: "Create account"
        }
    }

    var actionTitle: String {
        switch self {
        case .signIn: "Sign in"
        case .createAccount: "Create account"
        }
    }
}

enum LoginDisclosure: Sendable {
    case direct, customServer

    var title: String {
        switch self {
        case .direct: "Direct URL"
        case .customServer: "Custom Connect server"
        }
    }

    var icon: MynaIcon {
        switch self {
        case .direct: .link
        case .customServer: .servers
        }
    }
}

struct LoginModeSwitch: View {
    @Binding var mode: LoginMode

    @Environment(\.palette) private var palette
    @Namespace private var segmentSpace

    var body: some View {
        HStack(spacing: 2) {
            ForEach(LoginMode.allCases, id: \.self) { option in
                segment(option)
            }
        }
        .padding(3)
        .background(palette.recessed, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(palette.hairline, lineWidth: 0.5)
        }
    }

    private func segment(_ option: LoginMode) -> some View {
        let isSelected = mode == option

        return Button {
            withAnimation(Motion.snappy) { mode = option }
        } label: {
            Text(option.title)
                .font(.geist(size: 13, weight: isSelected ? .semibold : .medium))
                .foregroundStyle(isSelected ? palette.fg : palette.fgSubtle)
                .frame(maxWidth: .infinity, minHeight: 32)
                .background {
                    if isSelected {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(palette.raised)
                            .overlay {
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .strokeBorder(palette.edge, lineWidth: 0.5)
                            }
                            .matchedGeometryEffect(id: "login.segment", in: segmentSpace)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

struct OrRule: View {
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 12) {
            Hairline()
            Text("OR")
                .font(.geist(size: 10.5, weight: .semibold))
                .tracking(1.2)
                .foregroundStyle(palette.fgSubtle)
            Hairline()
        }
        .padding(.vertical, 2)
    }
}

struct LoginDisclosureRow<Content: View>: View {
    let disclosure: LoginDisclosure
    @Binding var expanded: LoginDisclosure?
    @ViewBuilder var content: () -> Content

    @Environment(\.palette) private var palette

    var body: some View {
        let isOpen = expanded == disclosure

        VStack(spacing: 0) {
            Button {
                withAnimation(Motion.gentle) { expanded = isOpen ? nil : disclosure }
            } label: {
                HStack(spacing: 12) {
                    ScuttleIcon(disclosure.icon, size: 17)
                        .foregroundStyle(palette.fgMuted)
                        .frame(width: 20)
                    Text(disclosure.title)
                        .font(.geist(size: 14, weight: .medium))
                        .foregroundStyle(palette.fg)
                    Spacer()
                    ScuttleIcon(.chevronRight, size: 15)
                        .foregroundStyle(palette.fgSubtle)
                        .rotationEffect(.degrees(isOpen ? 90 : 0))
                }
                .padding(.horizontal, 16)
                .frame(minHeight: 46)
            }
            .buttonStyle(RowButtonStyle())
            .accessibilityAddTraits(.isButton)
            .accessibilityValue(isOpen ? "Expanded" : "Collapsed")

            if isOpen {
                content()
                    .padding(.horizontal, 16)
                    .padding(.bottom, 16)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .clipped()
    }
}

/// GitHub device sign-in: the one-time code to type on github.com, plus a live wait state.
struct DeviceCodeCard: View {
    let userCode: String
    let verificationURL: URL?
    let onCancel: () -> Void

    @Environment(\.palette) private var palette
    @Environment(\.openURL) private var openURL

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        VStack(spacing: 14) {
            VStack(spacing: 6) {
                Text("Enter this code on GitHub")
                    .font(.geist(size: 13, weight: .medium))
                    .foregroundStyle(palette.fgMuted)
                Button {
                    Clipboard.copy(userCode)
                } label: {
                    Text(userCode)
                        .font(.geist(size: 28, weight: .semibold, mono: true))
                        .tracking(3)
                        .foregroundStyle(palette.fg)
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel("Copy code \(userCode)")
                Text("Tap the code to copy it")
                    .font(.geist(size: 11))
                    .foregroundStyle(palette.fgSubtle)
            }

            HStack(spacing: 10) {
                Button("Cancel", action: onCancel)
                    .buttonStyle(SecondaryButtonStyle())
                if let verificationURL {
                    Button {
                        openURL(verificationURL)
                    } label: {
                        Label("Open GitHub", icon: .arrowUpRight)
                    }
                    .buttonStyle(PrimaryButtonStyle())
                }
            }

            HStack(spacing: 8) {
                ActivitySpinner(size: 11, lineWidth: 1.5)
                Text("Waiting for approval…")
                    .font(.geist(size: 12))
                    .foregroundStyle(palette.fgSubtle)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity)
        .background(palette.recessed, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.5) }
    }
}
