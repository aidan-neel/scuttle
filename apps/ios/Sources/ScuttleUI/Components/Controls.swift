import SwiftUI

struct PressableStyle: PrimitiveButtonStyle {
    var pressedScale: CGFloat = 0.93
    var navigates = false

    func makeBody(configuration: Configuration) -> some View {
        FeedbackButton(configuration: configuration, scale: pressedScale, navigates: navigates) {
            configuration.label.contentShape(Rectangle())
        }
    }
}

struct RowButtonStyle: PrimitiveButtonStyle {
    var navigates = false

    func makeBody(configuration: Configuration) -> some View {
        FeedbackButton(configuration: configuration, scale: 0.98, row: true, navigates: navigates) {
            configuration.label.contentShape(Rectangle())
        }
    }
}

struct FeedbackButton<Label: View>: View {
    let configuration: PrimitiveButtonStyleConfiguration
    let scale: CGFloat
    var row = false
    var navigates = false
    @ViewBuilder let label: () -> Label

    @Environment(\.hapticsEnabled) private var hapticsEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isEnabled) private var enabled
    @State private var down: ContinuousClock.Instant?
    @State private var feedback: PressTiming?
    @State private var pendingNavigation = false

    var body: some View {
        let active = down != nil || feedback != nil

        Button(role: configuration.role, action: activate, label: label)
            .buttonStyle(PressTrackingStyle(down: $down))
            .modifier(PressEffect(active: active, scale: scale, row: row))
            .task(id: feedback) {
                guard let feedback else { return }

                if pendingNavigation {
                    try? await Task.sleep(until: feedback.navigate, clock: .continuous)
                    guard !Task.isCancelled else { return }
                    pendingNavigation = false
                    if enabled { configuration.trigger() }
                }

                try? await Task.sleep(until: feedback.release, clock: .continuous)
                guard !Task.isCancelled else { return }
                self.feedback = nil
            }
            .onDisappear {
                down = nil
                pendingNavigation = false
                feedback = nil
            }
    }

    private func activate() {
        guard !pendingNavigation else { return }
        if row {
            Haptics.selection(enabled: hapticsEnabled)
        } else {
            Haptics.tap(enabled: hapticsEnabled)
        }

        let now = ContinuousClock.now
        let timing = PressTiming(down: down, lift: now)
        feedback = timing.release > now ? timing : nil
        pendingNavigation = navigates && !reduceMotion && timing.navigate > now
        if !pendingNavigation { configuration.trigger() }
    }
}

struct PressTiming: Equatable {
    let navigate: ContinuousClock.Instant
    let release: ContinuousClock.Instant

    init(down: ContinuousClock.Instant?, lift: ContinuousClock.Instant) {
        let start = down ?? lift
        navigate = start + .milliseconds(100)
        release = start + .milliseconds(165)
    }
}

private struct PressTrackingStyle: ButtonStyle {
    @Binding var down: ContinuousClock.Instant?

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .onChange(of: configuration.isPressed) { _, pressed in
                down = pressed ? .now : nil
            }
    }
}

struct PressEffect: ViewModifier {
    let active: Bool
    let scale: CGFloat
    var row = false

    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .environment(\.scuttlePressed, active)
            .background {
                if row {
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(palette.fg.opacity(active ? 0.12 : 0))
                }
            }
            .opacity(active && !row ? 0.82 : 1)
            .scaleEffect(active && !reduceMotion ? scale : 1)
            .animation(active ? Motion.press : Motion.release, value: active)
    }
}

struct PrimaryButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FilledBody(configuration: configuration, isPrimary: true)
    }
}

struct SecondaryButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FilledBody(configuration: configuration, isPrimary: false)
    }
}

private struct FilledBody: View {
    let configuration: PrimitiveButtonStyleConfiguration
    let isPrimary: Bool

    @Environment(\.palette) private var palette
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        let label = configuration.label
            .font(.geist(size: 15, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 46)
            .contentShape(shape)

        FeedbackButton(configuration: configuration, scale: 0.97) {
            if isPrimary {
                label.foregroundStyle(palette.onPrimary).scuttlePrimaryButton(in: shape)
            } else {
                label.foregroundStyle(isEnabled ? palette.fg : palette.fgMuted).scuttleRaisedButton(in: shape)
            }
        }
    }
}

struct ScuttleScroll<Content: View>: View {
    var anchorsToBottom = false
    @ViewBuilder var content: () -> Content

    @Environment(\.isSnapshotRendering) private var isSnapshotRendering

    var body: some View {
        if isSnapshotRendering {
            Color.clear
                .overlay(alignment: anchorsToBottom ? .bottom : .top) {
                    VStack(spacing: 0, content: content)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .clipped()
        } else {
            ScrollView {
                VStack(spacing: 0, content: content)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .defaultScrollAnchor(anchorsToBottom ? .bottom : .top)
        }
    }
}

enum FieldKind: Sendable {
    case plain, name, email, password, url, code
}

struct ScuttleField: View {
    let placeholder: String
    @Binding var text: String
    var kind: FieldKind = .plain
    var icon: MynaIcon?

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @FocusState private var isFocused: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 11, style: .continuous)

        HStack(spacing: 10) {
            if let icon {
                ScuttleIcon(icon, size: 17)
                    .foregroundStyle(palette.fgSubtle)
                    .frame(width: 16)
            }
            input
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
        .background(palette.recessed, in: shape)
        .overlay {
            shape.strokeBorder(isFocused ? palette.accent : palette.edge, lineWidth: isFocused ? 1 : 0.5)
        }
        .animation(.easeOut(duration: 0.15), value: isFocused)
    }

    private var font: Font {
        kind == .code ? .geist(size: 15, mono: true) : .geist(size: 15)
    }

    @ViewBuilder
    private var input: some View {
        if isSnapshotRendering {
            Text(snapshotText)
                .font(font)
                .foregroundStyle(text.isEmpty ? palette.fgSubtle : palette.fg)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else if kind == .password {
            SecureField(text: $text, prompt: prompt) { Text(placeholder) }
                .font(font)
                .foregroundStyle(palette.fg)
                .focused($isFocused)
                .inputTraits(for: kind)
        } else {
            TextField(text: $text, prompt: prompt) { Text(placeholder) }
                .font(font)
                .foregroundStyle(palette.fg)
                .focused($isFocused)
                .inputTraits(for: kind)
        }
    }

    private var prompt: Text {
        Text(placeholder).foregroundStyle(palette.fgSubtle)
    }

    private var snapshotText: String {
        guard !text.isEmpty else { return placeholder }
        return kind == .password ? String(repeating: "•", count: text.count) : text
    }
}

private extension View {
    @ViewBuilder
    func inputTraits(for kind: FieldKind) -> some View {
        #if os(iOS)
        switch kind {
        case .plain:
            self
        case .name:
            self.textInputAutocapitalization(.words).textContentType(.name)
        case .email:
            self.textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.emailAddress).textContentType(.emailAddress)
        case .password:
            self.textInputAutocapitalization(.never).autocorrectionDisabled().textContentType(.password)
        case .url:
            self.textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL).textContentType(.URL)
        case .code:
            self.textInputAutocapitalization(.characters).autocorrectionDisabled().keyboardType(.asciiCapable)
        }
        #else
        self.autocorrectionDisabled(kind != .plain && kind != .name)
        #endif
    }
}

/// A custom switch so the same control renders in snapshots, where `Toggle` cannot.
struct ScuttleSwitch: View {
    let isOn: Bool
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            Capsule()
                .fill(isOn ? palette.accent : palette.fg.opacity(0.14))
                .frame(width: 44, height: 26)
                .overlay(alignment: isOn ? .trailing : .leading) {
                    Circle()
                        .fill(Color.white)
                        .padding(2.5)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .animation(Motion.snappy, value: isOn)
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(isOn ? "On" : "Off")
    }
}
