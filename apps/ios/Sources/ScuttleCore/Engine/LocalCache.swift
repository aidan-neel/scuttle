import Foundation
import Security

public protocol KeyValueCache: Sendable {
    func readData(forKey key: String) -> Data?
    func writeData(_ data: Data, forKey key: String)
    func remove(forKey key: String)
    func readSecret(forKey key: String) -> String?
    func writeSecret(_ value: String, forKey key: String)
    func removeSecret(forKey key: String)
}

public final class MemoryCache: KeyValueCache, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: Data] = [:]
    private var secrets: [String: String] = [:]

    public init() {}

    public func readData(forKey key: String) -> Data? {
        lock.lock(); defer { lock.unlock() }
        return values[key]
    }

    public func writeData(_ data: Data, forKey key: String) {
        lock.lock(); defer { lock.unlock() }
        values[key] = data
    }

    public func remove(forKey key: String) {
        lock.lock(); defer { lock.unlock() }
        values.removeValue(forKey: key)
    }

    public func readSecret(forKey key: String) -> String? {
        lock.lock(); defer { lock.unlock() }
        return secrets[key]
    }

    public func writeSecret(_ value: String, forKey key: String) {
        lock.lock(); defer { lock.unlock() }
        secrets[key] = value
    }

    public func removeSecret(forKey key: String) {
        lock.lock(); defer { lock.unlock() }
        secrets.removeValue(forKey: key)
    }
}

public final class DiskKeychainCache: KeyValueCache, @unchecked Sendable {
    private let lock = NSLock()
    private let directory: URL
    private let service: String
    private var l1: [String: Data] = [:]
    private var l1Secrets: [String: String] = [:]

    public init(service: String = "dev.scuttle.ios") {
        self.service = service
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        self.directory = base.appendingPathComponent("ScuttleMobileCache", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    public func readData(forKey key: String) -> Data? {
        lock.lock()
        if let hit = l1[key] {
            lock.unlock()
            return hit
        }
        lock.unlock()

        let url = fileURL(for: key)
        guard let data = try? Data(contentsOf: url) else { return nil }
        lock.lock()
        l1[key] = data
        lock.unlock()
        return data
    }

    public func writeData(_ data: Data, forKey key: String) {
        lock.lock()
        l1[key] = data
        lock.unlock()
        let url = fileURL(for: key)
        try? data.write(to: url, options: .atomic)
    }

    public func remove(forKey key: String) {
        lock.lock()
        l1.removeValue(forKey: key)
        lock.unlock()
        try? FileManager.default.removeItem(at: fileURL(for: key))
    }

    public func readSecret(forKey key: String) -> String? {
        lock.lock()
        if let hit = l1Secrets[key] {
            lock.unlock()
            return hit
        }
        lock.unlock()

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
        lock.lock()
        l1Secrets[key] = value
        lock.unlock()
        return value
    }

    public func writeSecret(_ value: String, forKey key: String) {
        lock.lock()
        l1Secrets[key] = value
        lock.unlock()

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
        lock.lock()
        l1Secrets.removeValue(forKey: key)
        lock.unlock()

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
        ]
        SecItemDelete(query as CFDictionary)
    }

    private func fileURL(for key: String) -> URL {
        let safe = key.map { ($0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-")) ? $0 : "_" }
        return directory.appendingPathComponent("\(String(safe)).json")
    }
}
