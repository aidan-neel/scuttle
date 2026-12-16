import Foundation

public struct PushPreferences: Codable, Sendable, Equatable {
    public var needsInput: Bool
    public var approvals: Bool
    public var workerQuestions: Bool
    public var turnCompleted: Bool
    public var turnFailed: Bool
    public var checkIns: Bool

    public static let `default` = PushPreferences()

    public init(
        needsInput: Bool = true,
        approvals: Bool = true,
        workerQuestions: Bool = true,
        turnCompleted: Bool = true,
        turnFailed: Bool = true,
        checkIns: Bool = true
    ) {
        self.needsInput = needsInput
        self.approvals = approvals
        self.workerQuestions = workerQuestions
        self.turnCompleted = turnCompleted
        self.turnFailed = turnFailed
        self.checkIns = checkIns
    }

    private enum CodingKeys: String, CodingKey {
        case needsInput, approvals, workerQuestions, turnCompleted, turnFailed, checkIns
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        needsInput = try c.decodeIfPresent(Bool.self, forKey: .needsInput) ?? true
        approvals = try c.decodeIfPresent(Bool.self, forKey: .approvals) ?? true
        workerQuestions = try c.decodeIfPresent(Bool.self, forKey: .workerQuestions) ?? true
        turnCompleted = try c.decodeIfPresent(Bool.self, forKey: .turnCompleted) ?? true
        turnFailed = try c.decodeIfPresent(Bool.self, forKey: .turnFailed) ?? true
        checkIns = try c.decodeIfPresent(Bool.self, forKey: .checkIns) ?? true
    }
}

public enum PushNotificationCategory: String, Codable, Sendable, CaseIterable {
    case approval
    case question
    case needsInput = "needs_input"
    case turnCompleted = "turn_completed"
    case turnFailed = "turn_failed"
    case checkIn = "check_in"

    public var preferenceKeyPath: WritableKeyPath<PushPreferences, Bool> {
        switch self {
        case .approval: return \.approvals
        case .question: return \.workerQuestions
        case .needsInput: return \.needsInput
        case .turnCompleted: return \.turnCompleted
        case .turnFailed: return \.turnFailed
        case .checkIn: return \.checkIns
        }
    }
}

public struct RegisterPushDevicePayload: Codable, Sendable, Equatable {
    public let deviceToken: String
    public let platform: String
    public let apnsEnvironment: String
    public let deviceName: String?
    public let preferences: PushPreferences?

    public init(
        deviceToken: String,
        platform: String = "ios",
        apnsEnvironment: String,
        deviceName: String? = nil,
        preferences: PushPreferences? = nil
    ) {
        self.deviceToken = deviceToken
        self.platform = platform
        self.apnsEnvironment = apnsEnvironment
        self.deviceName = deviceName
        self.preferences = preferences
    }
}

public struct PushNotificationPayload: Codable, Sendable, Equatable {
    public let environmentId: String?
    public let threadId: String?
    public let agentId: String?
    public let category: String?

    public init(
        environmentId: String? = nil,
        threadId: String? = nil,
        agentId: String? = nil,
        category: String? = nil
    ) {
        self.environmentId = environmentId
        self.threadId = threadId
        self.agentId = agentId
        self.category = category
    }

    private enum CodingKeys: String, CodingKey {
        case environmentId, threadId, agentId, category
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        environmentId = try c.decodeIfPresent(String.self, forKey: .environmentId)
        threadId = try c.decodeIfPresent(String.self, forKey: .threadId)
        agentId = try c.decodeIfPresent(String.self, forKey: .agentId)
        category = try c.decodeIfPresent(String.self, forKey: .category)
    }

    public init?(userInfo: [AnyHashable: Any]) {
        let raw = Self.mergedUserInfo(userInfo)
        let env = Self.string(raw["environmentId"])
        let thread = Self.string(raw["threadId"])
        let agent = Self.string(raw["agentId"])
        let category = Self.string(raw["category"]) ?? Self.string(raw["apsCategory"])
        guard env != nil || thread != nil || agent != nil || category != nil else { return nil }
        self.init(environmentId: env, threadId: thread, agentId: agent, category: category)
    }

    public var notificationCategory: PushNotificationCategory? {
        category.flatMap(PushNotificationCategory.init(rawValue:))
    }

    private static func mergedUserInfo(_ userInfo: [AnyHashable: Any]) -> [AnyHashable: Any] {
        var result = userInfo
        if let aps = userInfo["aps"] as? [AnyHashable: Any] {
            for (key, value) in aps where result[key] == nil {
                result[key] = value
            }
            if result["category"] == nil, let apsCategory = aps["category"] {
                result["category"] = apsCategory
            }
        } else if let aps = userInfo["aps"] as? [String: Any] {
            for (key, value) in aps {
                let anyKey = AnyHashable(key)
                if result[anyKey] == nil { result[anyKey] = value }
            }
            if result["category"] == nil, let apsCategory = aps["category"] {
                result["category"] = apsCategory
            }
        }
        return result
    }

    private static func string(_ value: Any?) -> String? {
        if let value = value as? String, !value.isEmpty, value != "<null>" {
            return value
        }
        return nil
    }
}
