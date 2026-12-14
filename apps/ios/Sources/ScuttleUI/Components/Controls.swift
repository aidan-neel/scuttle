import SwiftUI

struct PressableStyle: PrimitiveButtonStyle {
    var pressedScale: CGFloat = 0.93

    func makeBody(configuration: Configuration) -> some View {
        FeedbackButton(configuration: configuration, scale: pressedScale) {
            configuration.label.contentShape(Rectangle())
        }
    }
}

struct RowButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FeedbackButton(configuration: configuration, scale: 0.98, row: true) {
            configuration.label.contentShape(Rectangle())
        }
    }
}

struct FeedbackButton<Label: View>: View {
    let configuration: PrimitiveButtonStyleConfiguration
    let scale: CGFloat
    var row = false
    @ViewBuilder let label: () -> Label

    @Environment(\.hapticsEnabled) private var hapticsEnabled
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var held = false
    @State private var highlightUntil: ContinuousClock.Instant?

    var body: some View {
        let active = held || highlightUntil != nil
        let release = Animation.spring(response: 0.24, dampingFraction: 0.78)

        Button(role: configuration.role) {
            highlightUntil = .now + .milliseconds(110)

            if row {
                Haptics.selection(enabled: hapticsEnabled)
            } else {
                Haptics.tap(enabled: hapticsEnabled)
            }

            configuration.trigger()
        } label: {
            label()
        }
        .buttonStyle(PressTrackingStyle(held: $held))
        .environment(\.scuttlePressed, active)
        .background {
            if row {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(palette.fg.opacity(active ? 0.12 : 0))
            }
        }
        .opacity(active && !row ? 0.76 : 1)
        .scaleEffect(active && !reduceMotion ? scale : 1)
        .animation(active ? nil : release, value: active)
        .task(id: highlightUntil) {
            guard let deadline = highlightUntil else { return }
            try? await Task.sleep(until: deadline, clock: .continuous)
            guard !Task.isCancelled else { return }
            highlightUntil = nil
        }
    }
}

private struct PressTrackingStyle: ButtonStyle {
    @Binding var held: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .onChange(of: configuration.isPressed) { _, down in held = down }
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
            .font(.system(size: 15, weight: .semibold))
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
    var systemImage: String?

    @Environment(\.palette) private var palette
    @Environment(\.isSnapshotRendering) private var isSnapshotRendering
    @FocusState private var isFocused: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 11, style: .continuous)

        HStack(spacing: 10) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(.system(size: 13, weight: .medium))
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
        kind == .code ? .system(size: 15, design: .monospaced) : .system(size: 15)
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
                        .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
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
