import Foundation

public struct CloudUser: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let login: String
    public let name: String?
    public let avatarUrl: String?
    public let createdAt: String
    public let provider: String?
    public let email: String?
    public let hasPassword: Bool?

    public init(
        id: String,
        login: String,
        name: String? = nil,
        avatarUrl: String? = nil,
        createdAt: String,
        provider: String? = "email",
        email: String? = nil,
        hasPassword: Bool? = true
    ) {
        self.id = id
        self.login = login
        self.name = name
        self.avatarUrl = avatarUrl
        self.createdAt = createdAt
        self.provider = provider
        self.email = email
        self.hasPassword = hasPassword
    }

    public var displayName: String {
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return name
        }
        return login
    }
}

public struct PasswordAuthResponse: Codable, Sendable, Equatable {
    public let sessionToken: String
    public let user: CloudUser
}

public struct AuthMeResponse: Codable, Sendable, Equatable {
    public let user: CloudUser
    public let accountHash: String
}

public struct DeviceStartResponse: Codable, Sendable, Equatable {
    public let deviceCode: String
    public let userCode: String
    public let verificationUri: String
    public let verificationUriComplete: String
    public let expiresAt: String
    public let intervalSeconds: Double
}

public enum DevicePollResponse: Sendable, Equatable, Decodable {
    case pending(intervalSeconds: Double)
    case approved(sessionToken: String, user: CloudUser)
    case expired

    private enum CodingKeys: String, CodingKey {
        case status, intervalSeconds, sessionToken, user
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let status = try container.decode(String.self, forKey: .status)
        switch status {
        case "approved":
            let token = try container.decode(String.self, forKey: .sessionToken)
            let user = try container.decode(CloudUser.self, forKey: .user)
            self = .approved(sessionToken: token, user: user)
        case "expired":
            self = .expired
        default:
            let interval = try container.decodeIfPresent(Double.self, forKey: .intervalSeconds) ?? 5
            self = .pending(intervalSeconds: interval)
        }
    }
}

public struct EnvironmentUpdateItem: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let kind: String
    public let name: String
    public let currentVersion: String?
    public let latestVersion: String?
    public let state: String
    public let message: String?
}

public struct EnvironmentUpdateRun: Codable, Sendable, Equatable {
    public let requestId: String
    public let phase: String
    public let startedAt: String
    public let finishedAt: String?
}

public struct EnvironmentUpdateReport: Codable, Sendable, Equatable {
    public let checkedAt: String
    public let items: [EnvironmentUpdateItem]
    public let run: EnvironmentUpdateRun?
}

public struct EnvironmentUpdateRequest: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let requestedAt: String
}

public struct LinkedEnvironment: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let hostname: String
    public let os: String
    public let arch: String
    public let scuttleVersion: String
    public let status: String
    public let localServer: String
    public let lastSeenAt: String?
    public let createdAt: String
    public let reachability: String?
    public let relayConnected: Bool?
    public let updates: EnvironmentUpdateReport?
    public let pendingUpdate: EnvironmentUpdateRequest?
    public var isCustomDirect: Bool?

    public init(
        id: String,
        name: String,
        hostname: String,
        os: String,
        arch: String,
        scuttleVersion: String,
        status: String,
        localServer: String,
        lastSeenAt: String? = nil,
        createdAt: String,
        reachability: String? = nil,
        relayConnected: Bool? = nil,
        updates: EnvironmentUpdateReport? = nil,
        pendingUpdate: EnvironmentUpdateRequest? = nil,
        isCustomDirect: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.hostname = hostname
        self.os = os
        self.arch = arch
        self.scuttleVersion = scuttleVersion
        self.status = status
        self.localServer = localServer
        self.lastSeenAt = lastSeenAt
        self.createdAt = createdAt
        self.reachability = reachability
        self.relayConnected = relayConnected
        self.updates = updates
        self.pendingUpdate = pendingUpdate
        self.isCustomDirect = isCustomDirect
    }

    public var isOnline: Bool {
        status == "online" || relayConnected == true || isCustomDirect == true
    }

    public var osDisplayName: String {
        switch os {
        case "darwin": return "macOS"
        case "win32": return "Windows"
        case "linux": return "Linux"
        default: return "Server"
        }
    }

    public var availableUpdatesCount: Int {
        updates?.items.filter { $0.state == "available" }.count ?? 0
    }
}

public struct EnvironmentListResponse: Codable, Sendable, Equatable {
    public let environments: [LinkedEnvironment]
}

public struct PairApproveResponse: Codable, Sendable, Equatable {
    public let environment: LinkedEnvironment
}

public struct WsTicketResponse: Codable, Sendable, Equatable {
    public let ticket: String
    public let expiresAt: String
}

public struct SyncedSettings: Codable, Sendable, Equatable {
    public var theme: String?
    public var enterBehavior: String?
    public var activeTurnDispatch: String?
    public var notifyOnTurnComplete: Bool?

    public init(
        theme: String? = nil,
        enterBehavior: String? = nil,
        activeTurnDispatch: String? = nil,
        notifyOnTurnComplete: Bool? = nil
    ) {
        self.theme = theme
        self.enterBehavior = enterBehavior
        self.activeTurnDispatch = activeTurnDispatch
        self.notifyOnTurnComplete = notifyOnTurnComplete
    }
}

public struct SettingsSnapshot: Codable, Sendable, Equatable {
    public let version: Int
    public let settings: SyncedSettings
    public let updatedAt: String?
}
