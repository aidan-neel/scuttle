import Foundation
import Security
import os

public protocol KeyValueCache: Sendable {
    func readData(forKey key: String) -> Data?
    func writeData(_ data: Data, forKey key: String)
    func remove(forKey key: String)
    func readSecret(forKey key: String) -> String?
    func writeSecret(_ value: String, forKey key: String)
    func removeSecret(forKey key: String)
}

public final class MemoryCache: KeyValueCache, Sendable {
    private struct State {
        var values: [String: Data] = [:]
        var secrets: [String: String] = [:]
    }

    private let state = OSAllocatedUnfairLock(initialState: State())

    public init() {}

    public func readData(forKey key: String) -> Data? {
        state.withLock { $0.values[key] }
    }

    public func writeData(_ data: Data, forKey key: String) {
        state.withLock { $0.values[key] = data }
    }

    public func remove(forKey key: String) {
        _ = state.withLock { $0.values.removeValue(forKey: key) }
    }

    public func readSecret(forKey key: String) -> String? {
        state.withLock { $0.secrets[key] }
    }

    public func writeSecret(_ value: String, forKey key: String) {
        state.withLock { $0.secrets[key] = value }
    }

    public func removeSecret(forKey key: String) {
        _ = state.withLock { $0.secrets.removeValue(forKey: key) }
    }
}

public final class DiskKeychainCache: KeyValueCache, Sendable {
    private struct State {
        var l1: [String: Data] = [:]
        var l1Secrets: [String: String] = [:]
        var urls: [String: URL] = [:]
    }

    private let state = OSAllocatedUnfairLock(initialState: State())
    private let directory: URL
    private let service: String

    public init(service: String = "dev.scuttle.ios") {
        self.service = service
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        self.directory = base.appendingPathComponent("ScuttleMobileCache", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    public func readData(forKey key: String) -> Data? {
        if let hit = state.withLock({ $0.l1[key] }) {
            return hit
        }

        let url = fileURL(for: key)
        guard let data = try? Data(contentsOf: url) else { return nil }
        state.withLock { $0.l1[key] = data }
        return data
    }

    public func writeData(_ data: Data, forKey key: String) {
        state.withLock { $0.l1[key] = data }
        let url = fileURL(for: key)
        try? data.write(to: url, options: .atomic)
    }

    public func remove(forKey key: String) {
        _ = state.withLock { $0.l1.removeValue(forKey: key) }
        try? FileManager.default.removeItem(at: fileURL(for: key))
    }

    public func readSecret(forKey key: String) -> String? {
        if let hit = state.withLock({ $0.l1Secrets[key] }) {
            return hit
        }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
            return nil
        }
        state.withLock { $0.l1Secrets[key] = value }
        return value
    }

    public func writeSecret(_ value: String, forKey key: String) {
        state.withLock { $0.l1Secrets[key] = value }

        let data = Data(value.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        SecItemDelete(query as CFDictionary)
        var attributes = query
        attributes[kSecValueData as String] = data
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(attributes as CFDictionary, nil)
    }

    public func removeSecret(forKey key: String) {
        _ = state.withLock { $0.l1Secrets.removeValue(forKey: key) }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        SecItemDelete(query as CFDictionary)
    }

    private func fileURL(for key: String) -> URL {
        state.withLock { s in
            if let cached = s.urls[key] { return cached }
            var safeBytes: [UInt8] = []
            safeBytes.reserveCapacity(key.utf8.count)
            for b in key.utf8 {
                let isSafe = (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b == 95 || b == 45
                safeBytes.append(isSafe ? b : 95)
            }
            let url = directory.appendingPathComponent("\(String(decoding: safeBytes, as: UTF8.self)).json")
            s.urls[key] = url
            return url
        }
    }
}

public final class BackgroundCacheWriter: Sendable {
    private enum PendingWrite: Sendable {
        case encode(@Sendable (JSONEncoder) -> Data?)
        case raw(Data)
    }

    private struct QueueState {
        var generations: [String: UInt64] = [:]
        var pending: [String: PendingWrite] = [:]
        var order: [String] = []
        var draining = false
        var drainTask: Task<Void, Never>?
    }

    private let cache: any KeyValueCache
    private let state = OSAllocatedUnfairLock(initialState: QueueState())

    public init(cache: any KeyValueCache) {
        self.cache = cache
    }

    public func write<T: Encodable & Sendable>(_ value: T, forKey key: String) {
        enqueue(.encode { encoder in try? encoder.encode(value) }, forKey: key)
    }

    public func writeData(_ data: Data, forKey key: String) {
        enqueue(.raw(data), forKey: key)
    }

    public func remove(forKey key: String) {
        state.withLock { s in
            s.generations[key, default: 0] += 1
            s.pending.removeValue(forKey: key)
            cache.remove(forKey: key)
        }
    }

    public func flush() async {
        let existingTask = state.withLock { $0.drainTask }
        await existingTask?.value
        if state.withLock({ !$0.pending.isEmpty }) {
            let task = ensureDrainTask()
            await task?.value
        }
    }

    private func enqueue(_ item: PendingWrite, forKey key: String) {
        let shouldStart: Bool = state.withLock { s in
            if s.pending[key] == nil {
                s.order.append(key)
            }
            s.pending[key] = item
            if !s.draining {
                s.draining = true
                return true
            }
            return false
        }
        if shouldStart {
            startDrainTask()
        }
    }

    private func ensureDrainTask() -> Task<Void, Never>? {
        let result: (Task<Void, Never>?, Bool) = state.withLock { s in
            if let existing = s.drainTask {
                return (existing, false)
            }
            guard !s.pending.isEmpty else { return (nil, false) }
            s.draining = true
            return (nil, true)
        }
        if let existing = result.0 {
            return existing
        }
        if result.1 {
            return startDrainTask()
        }
        return nil
    }

    @discardableResult
    private func startDrainTask() -> Task<Void, Never> {
        let task = Task.detached(priority: .utility) { [weak self] in
            guard let self else { return }
            let encoder = JSONEncoder()
            while true {
                let next: (String, PendingWrite, UInt64)? = self.state.withLock { s in
                    while !s.order.isEmpty {
                        let key = s.order.removeFirst()
                        if let item = s.pending.removeValue(forKey: key) {
                            return (key, item, s.generations[key, default: 0])
                        }
                    }
                    s.draining = false
                    s.drainTask = nil
                    return nil
                }
                guard let (key, item, generation) = next else { break }
                let data: Data?
                switch item {
                case .encode(let build):
                    data = build(encoder)
                case .raw(let raw):
                    data = raw
                }
                if let data {
                    self.state.withLock { s in
                        guard s.generations[key, default: 0] == generation else { return }
                        self.cache.writeData(data, forKey: key)
                    }
                }
            }
        }
        state.withLock { s in
            if s.draining {
                s.drainTask = task
            }
        }
        return task
    }
}
