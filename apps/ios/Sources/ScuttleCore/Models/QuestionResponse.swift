import Foundation

public struct InputQuestion: Codable, Equatable, Sendable, Identifiable {
    public let id: String
    public let question: String
    public let options: [ApprovalOption]
    public let multiSelect: Bool?
    public let allowCustom: Bool?
}

public enum QuestionAnswer: Encodable, Sendable, Equatable {
    case single(String)
    case multiple([String])

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .single(let value): try container.encode(value)
        case .multiple(let values): try container.encode(values)
        }
    }
}

public struct RespondApprovalPayload: Encodable, Sendable {
    public let optionId: String?
    public let answers: [String: QuestionAnswer]?
    public let customText: String?
    public let dismissed: Bool?

    public static let dismiss = RespondApprovalPayload(dismissed: true)

    public init(optionId: String) {
        self.init(optionId: optionId, answers: nil)
    }

    fileprivate init(
        optionId: String? = nil, answers: [String: QuestionAnswer]? = nil,
        customText: String? = nil, dismissed: Bool? = nil
    ) {
        self.optionId = optionId
        self.answers = answers
        self.customText = customText
        self.dismissed = dismissed
    }
}

extension PendingApproval {
    public var prompts: [InputQuestion] {
        if let questions, !questions.isEmpty { return questions }
        guard kind == "question" else { return [] }

        let text = description?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return [InputQuestion(
            id: "answer", question: text.isEmpty ? title : text, options: options,
            multiSelect: false, allowCustom: true)]
    }

    public func submission(_ answers: [String: QuestionAnswer]) -> RespondApprovalPayload {
        guard questions?.isEmpty != false, case .single(let value) = answers["answer"] else {
            return RespondApprovalPayload(answers: answers)
        }

        let custom = options.contains { $0.id == value } ? nil : value
        return RespondApprovalPayload(optionId: value, answers: answers, customText: custom)
    }
}
