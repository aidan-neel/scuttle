import SwiftUI

struct PressableStyle: ButtonStyle {
    var pressedScale: CGFloat = 0.96

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .scaleEffect(configuration.isPressed ? pressedScale : 1)
            .opacity(configuration.isPressed ? 0.82 : 1)
            .animation(Motion.snappy, value: configuration.isPressed)
    }
}

/// Flat list rows: no card, just a faint wash while the finger is down.
struct RowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        RowBody(configuration: configuration)
    }

    private struct RowBody: View {
        let configuration: ButtonStyleConfiguration

        @Environment(\.palette) private var palette

        var body: some View {
            configuration.label
                .contentShape(Rectangle())
                .background(palette.fg.opacity(configuration.isPressed ? 0.05 : 0))
                .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
        }
    }
}

struct PrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FilledBody(configuration: configuration, isPrimary: true)
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        FilledBody(configuration: configuration, isPrimary: false)
    }
}

private struct FilledBody: View {
    let configuration: ButtonStyleConfiguration
    let isPrimary: Bool

    @Environment(\.palette) private var palette
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        let fill = isPrimary ? (isEnabled ? palette.primaryFill : palette.raised) : palette.raised
        let labelColor = isPrimary ? (isEnabled ? palette.onPrimary : palette.fgSubtle) : (isEnabled ? palette.fg : palette.fgSubtle)
        let border = (isPrimary && isEnabled) ? Color.clear : palette.edge

        configuration.label
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(labelColor)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(fill, in: shape)
            .overlay {
                shape.strokeBorder(border, lineWidth: 0.5)
            }
            .contentShape(shape)
            .scaleEffect(configuration.isPressed ? 0.985 : 1)
            .opacity(configuration.isPressed ? 0.86 : 1)
            .animation(Motion.snappy, value: configuration.isPressed)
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
                .animation(Motion.snappy, value: isOn)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(isOn ? "On" : "Off")
    }
}

struct FilterPill: View {
    let title: String
    let isSelected: Bool
    var count: Int?
    let action: () -> Void

    @Environment(\.palette) private var palette

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Text(title)
                if let count, count > 0 {
                    Text("\(count)")
                        .foregroundStyle(isSelected ? palette.fgMuted : palette.fgSubtle)
                }
            }
            .font(.system(size: 13, weight: isSelected ? .semibold : .medium).monospacedDigit())
            .foregroundStyle(isSelected ? palette.fg : palette.fgMuted)
            .padding(.horizontal, 12)
            .frame(height: 30)
            .background(palette.fg.opacity(isSelected ? 0.09 : 0), in: Capsule())
            .overlay {
                Capsule().strokeBorder(isSelected ? palette.edgeStrong : palette.hairline, lineWidth: 0.5)
            }
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}
