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
    public var sansFont: String?
    public var displayFont: String?
    public var monoFont: String?
    public var ditherBackground: Bool?
    public var enterBehavior: String?
    public var activeTurnDispatch: String?
    public var notifyOnTurnComplete: Bool?
    public var notifyOnlyWhenUnfocused: Bool?
    public var favoriteModels: [String]?

    public init(
        theme: String? = nil,
        sansFont: String? = nil,
        displayFont: String? = nil,
        monoFont: String? = nil,
        ditherBackground: Bool? = nil,
        enterBehavior: String? = nil,
        activeTurnDispatch: String? = nil,
        notifyOnTurnComplete: Bool? = nil,
        notifyOnlyWhenUnfocused: Bool? = nil,
        favoriteModels: [String]? = nil
    ) {
        self.theme = theme
        self.sansFont = sansFont
        self.displayFont = displayFont
        self.monoFont = monoFont
        self.ditherBackground = ditherBackground
        self.enterBehavior = enterBehavior
        self.activeTurnDispatch = activeTurnDispatch
        self.notifyOnTurnComplete = notifyOnTurnComplete
        self.notifyOnlyWhenUnfocused = notifyOnlyWhenUnfocused
        self.favoriteModels = favoriteModels
    }
}

public struct SettingsSnapshot: Codable, Sendable, Equatable {
    public let version: Int
    public let settings: SyncedSettings
    public let updatedAt: String?
}

public struct CloudProject: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let name: String
    public let repoUrl: String
    public let githubRepo: String?
    public let defaultBranch: String?
    public let updatedAt: String
    public let deletedAt: String?
}

public struct CloudProjectsSnapshot: Codable, Sendable, Equatable {
    public let projects: [CloudProject]
    public let syncedAt: String?
}

public struct UserPreferences: Codable, Sendable, Equatable {
    public var theme: ScuttleThemeID
    public var sansFont: String?
    public var displayFont: String?
    public var monoFont: String?
    public var ditherBackground: Bool?
    public var enterBehavior: String?
    public var notifyOnlyWhenUnfocused: Bool?
    public var hapticsEnabled: Bool
    public var connectURL: String
    public var showPerfHud: Bool
    public var activeTurnDispatch: String
    public var notifyOnTurnComplete: Bool
    public var favoriteModels: [String]

    public init(
        theme: ScuttleThemeID = .obsidian,
        hapticsEnabled: Bool = true,
        connectURL: String = ConnectClient.defaultBaseURL,
        showPerfHud: Bool = false,
        activeTurnDispatch: String = "queue",
        notifyOnTurnComplete: Bool = true,
        favoriteModels: [String] = []
    ) {
        self.theme = theme
        self.hapticsEnabled = hapticsEnabled
        self.connectURL = connectURL
        self.showPerfHud = showPerfHud
        self.activeTurnDispatch = activeTurnDispatch
        self.notifyOnTurnComplete = notifyOnTurnComplete
        self.favoriteModels = favoriteModels
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        theme = try c.decodeIfPresent(ScuttleThemeID.self, forKey: .theme) ?? .obsidian
        sansFont = try c.decodeIfPresent(String.self, forKey: .sansFont)
        displayFont = try c.decodeIfPresent(String.self, forKey: .displayFont)
        monoFont = try c.decodeIfPresent(String.self, forKey: .monoFont)
        ditherBackground = try c.decodeIfPresent(Bool.self, forKey: .ditherBackground)
        enterBehavior = try c.decodeIfPresent(String.self, forKey: .enterBehavior)
        notifyOnlyWhenUnfocused = try c.decodeIfPresent(Bool.self, forKey: .notifyOnlyWhenUnfocused)
        hapticsEnabled = try c.decodeIfPresent(Bool.self, forKey: .hapticsEnabled) ?? true
        connectURL = try c.decodeIfPresent(String.self, forKey: .connectURL) ?? ConnectClient.defaultBaseURL
        showPerfHud = try c.decodeIfPresent(Bool.self, forKey: .showPerfHud) ?? false
        activeTurnDispatch = try c.decodeIfPresent(String.self, forKey: .activeTurnDispatch) ?? "queue"
        notifyOnTurnComplete = try c.decodeIfPresent(Bool.self, forKey: .notifyOnTurnComplete) ?? true
        favoriteModels = try c.decodeIfPresent([String].self, forKey: .favoriteModels) ?? []
    }

    public static let `default` = UserPreferences()
}
