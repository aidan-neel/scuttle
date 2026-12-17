import ScuttleCore
import SwiftUI

@MainActor @Observable
final class WorkspacePreferences {
    var renameError: String?
    private weak var store: ScuttleStore?
    private let defaults: UserDefaults?
    private let key: String
    private let namesKey: String
    private var names: [String: String]
    private var values: [String: String] {
        didSet { defaults?.set(values, forKey: key) }
    }

    init(_ store: ScuttleStore, snapshot: Bool = false) {
        self.store = store
        let account: String
        if case .signedIn(let user, _, _) = store.auth { account = user.id } else { account = "direct" }
        key = "workspace.\(account).\(store.activeEnvironmentId ?? "")"
        namesKey = "machineNames.\(account)"
        defaults = snapshot ? nil : .standard
        names = defaults?.dictionary(forKey: namesKey) as? [String: String] ?? [:]
        values = defaults?.dictionary(forKey: key) as? [String: String] ?? [:]
    }

    subscript(_ name: String) -> String {
        get { values[name] ?? "" }
        set { values[name] = newValue.isEmpty ? nil : newValue }
    }

    var hasLocalTitles: Bool { values.keys.contains { $0.hasPrefix("title.") } }

    var hasLocalUnarchivedOverrides: Bool {
        values.contains { $0.key.hasPrefix("archive.") && $0.value == "false" }
    }

    func title(_ item: ThreadItem) -> String { values["title.\(item.id)"] ?? item.title }
    func name(_ env: LinkedEnvironment) -> String { names[env.id] ?? env.name }

    func rename(_ env: LinkedEnvironment, to name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        names[env.id] = trimmed.isEmpty ? nil : trimmed
        defaults?.set(names, forKey: namesKey)
    }

    func pinned(_ item: ThreadItem) -> Bool { flag("pin.\(item.id)", fallback: item.pinnedAt != nil) }
    func archived(_ item: ThreadItem) -> Bool { flag("archive.\(item.id)", fallback: item.archivedAt != nil) }

    private func flag(_ key: String, fallback: Bool) -> Bool {
        guard let value = values[key] else { return fallback }
        return value == "true"
    }

    func preferred(_ key: String) -> String {
        self[key].isEmpty ? self["recent" + key.capitalized] : self[key]
    }

    func isFavoriteModel(_ id: String) -> Bool {
        let canonical = Self.canonicalFavoriteKey(id)
        if let synced = store?.preferences.favoriteModels,
           synced.contains(canonical) || synced.contains(id) {
            return true
        }
        return values["favModel.\(id)"] == "true" || values["favModel.\(canonical)"] == "true"
    }

    func toggleFavoriteModel(_ id: String) {
        let canonical = Self.canonicalFavoriteKey(id)
        values["favModel.\(id)"] = nil
        values["favModel.\(canonical)"] = nil
        store?.toggleFavoriteModel(canonical)
    }

    private static func canonicalFavoriteKey(_ raw: String) -> String {
        if raw.contains("::") { return raw }
        if let slash = raw.firstIndex(of: "/") {
            return "\(raw[..<slash])::\(raw[raw.index(after: slash)...])"
        }
        return raw
    }

    func isHiddenModel(_ id: String) -> Bool { values["hideModel.\(id)"] == "true" }
    func toggleHiddenModel(_ id: String) {
        values["hideModel.\(id)"] = isHiddenModel(id) ? nil : "true"
    }
}

@MainActor @Observable
final class FailedDrafts {
    private struct Key: Hashable {
        let environment: String
        let thread: String?
    }

    struct Draft {
        let text: String
        let uploads: [AttachmentUpload]
    }

    private var drafts: [Key: Draft] = [:]
    private(set) var version = 0

    func save(_ text: String, environment: String, thread: String?, uploads: [AttachmentUpload] = []) {
        let key = Key(environment: environment, thread: thread)
        let previous = drafts[key]
        let combined = [previous?.text, text].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n")
        drafts[key] = Draft(text: combined, uploads: (previous?.uploads ?? []) + uploads)
        version &+= 1
    }

    func take(environment: String, thread: String?) -> Draft? {
        drafts.removeValue(forKey: Key(environment: environment, thread: thread))
    }
}
