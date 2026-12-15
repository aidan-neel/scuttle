import ScuttleCore
import SwiftUI

private struct AnswerDraft {
    var selected: Set<String> = []
    var custom = ""
    var editing = false

    func answer(for prompt: InputQuestion) -> QuestionAnswer? {
        var values = prompt.options.map(\.id).filter(selected.contains)
        let text = custom.trimmingCharacters(in: .whitespacesAndNewlines)
        if (prompt.allowCustom != false || prompt.options.isEmpty) && !text.isEmpty {
            values.append(text)
        }
        guard let first = values.first else { return nil }

        return prompt.multiSelect == true ? .multiple(values) : .single(first)
    }
}

struct QuestionCard: View {
    let approval: PendingApproval
    let onRespond: (RespondApprovalPayload) -> Void

    @Environment(\.palette) private var palette
    @ScaledMetric private var size: CGFloat = 17
    @State private var drafts: [String: AnswerDraft] = [:]
    @FocusState private var editing: String?

    private var prompts: [InputQuestion] { approval.prompts }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .continuous)

        VStack(alignment: .leading, spacing: 12) {
            ForEach(prompts) { prompt in
                section(prompt)
            }

            if prompts.count > 1 || prompts.first?.multiSelect == true {
                Button("Send answers") { submit() }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(answers.count != prompts.count)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .foregroundStyle(palette.fg)
        .background(palette.bubble, in: shape)
        .overlay { shape.strokeBorder(palette.edge, lineWidth: 0.75) }
        .padding(.trailing, size > 20 ? 0 : 40)
    }

    private func section(_ prompt: InputQuestion) -> some View {
        let draft = drafts[prompt.id] ?? AnswerDraft()
        let canType = prompt.allowCustom != false || prompt.options.isEmpty
        let showField = prompt.options.isEmpty || draft.editing

        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 0) {
                Text(prompt.question)
                    .foregroundStyle(palette.fg)
                    .font(.geist(size: size, weight: .semibold))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)

                if canType && !showField {
                    Button {
                        drafts[prompt.id, default: AnswerDraft()].editing = true
                        editing = prompt.id
                    } label: {
                        ScuttleIcon(.pencil, size: 15).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Write an answer")
                }
                if prompt.id == prompts.first?.id {
                    Button { onRespond(.dismiss) } label: {
                        ScuttleIcon(.x, size: 18).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Dismiss question")
                }
            }
            .buttonStyle(PressableStyle())
            .foregroundStyle(palette.fgSubtle)
            .padding(.trailing, -10)

            ForEach(Array(prompt.options.enumerated()), id: \.element.id) { index, option in
                optionRow(option, index: index, selected: draft.selected.contains(option.id)) {
                    if prompt.multiSelect == true {
                        drafts[prompt.id, default: AnswerDraft()].selected.formSymmetricDifference([option.id])
                    } else if prompts.count == 1 {
                        onRespond(approval.submission([prompt.id: .single(option.id)]))
                    } else {
                        drafts[prompt.id] = AnswerDraft(selected: [option.id])
                    }
                }
            }

            if showField {
                HStack {
                    TextField("Your answer", text: Binding(
                        get: { drafts[prompt.id]?.custom ?? "" },
                        set: { drafts[prompt.id, default: AnswerDraft()].custom = $0 }
                    ), axis: .vertical)
                        .focused($editing, equals: prompt.id)
                        .font(.geist(size: size))
                        .lineLimit(1...6)
                        .textFieldStyle(.plain)
                        .onChange(of: draft.custom) {
                            if prompt.multiSelect != true { drafts[prompt.id]?.selected.removeAll() }
                        }

                    if prompts.count == 1 && prompt.multiSelect != true {
                        Button(action: submit) {
                            ScuttleIcon(.arrowUp).frame(width: 44, height: 44)
                        }
                        .buttonStyle(PressableStyle())
                        .accessibilityLabel("Send answer")
                        .disabled(answers.isEmpty)
                    }
                }
                .padding(.leading, 10)
                .frame(minHeight: 44)
                .background(palette.chipFill, in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }

    private func optionRow(
        _ option: ApprovalOption, index: Int, selected: Bool, action: @escaping () -> Void
    ) -> some View {
        let badge = RoundedRectangle(cornerRadius: 7, style: .continuous)
        let key = index < 26 ? String("ABCDEFGHIJKLMNOPQRSTUVWXYZ".dropFirst(index).prefix(1)) : String(index + 1)

        return Button(action: action) {
            HStack(spacing: 10) {
                Group {
                    if selected {
                        ScuttleIcon(.check, size: 16)
                    } else {
                        Text(key).font(.geist(size: size * 0.73, weight: .medium))
                    }
                }
                .frame(width: max(24, size * 1.4), height: max(24, size * 1.4))
                .foregroundStyle(selected ? palette.onPrimary : palette.fgSubtle)
                .background(selected ? palette.primaryFill : palette.chipFill, in: badge)
                .overlay { badge.strokeBorder(palette.edge, lineWidth: 0.75) }
                .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 3) {
                    Text(option.label).font(.geist(size: size))
                    if let detail = option.description, !detail.isEmpty {
                        Text(detail).font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .multilineTextAlignment(.leading)
                .padding(.vertical, 5)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var answers: [String: QuestionAnswer] {
        var result: [String: QuestionAnswer] = [:]
        for prompt in prompts {
            result[prompt.id] = drafts[prompt.id]?.answer(for: prompt)
        }
        return result
    }

    private func submit() {
        let values = answers
        guard values.count == prompts.count else { return }
        onRespond(approval.submission(values))
    }
}
