import Foundation
import Network

public protocol NetworkPathMonitoring: AnyObject, Sendable {
    func start(onChange: @escaping @Sendable () -> Void)
    func cancel()
}

public final class NetworkPathMonitor: NetworkPathMonitoring, @unchecked Sendable {
    private struct Signature: Equatable {
        let satisfied: Bool
        let wifi: Bool
        let cellular: Bool
        let wired: Bool
        let other: Bool

        init(_ path: NWPath) {
            satisfied = path.status == .satisfied
            wifi = path.usesInterfaceType(.wifi)
            cellular = path.usesInterfaceType(.cellular)
            wired = path.usesInterfaceType(.wiredEthernet)
            other = path.usesInterfaceType(.other)
        }
    }

    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "dev.scuttle.ios.network-path")
    private let debounce: TimeInterval
    private let lock = NSLock()
    private var lastSignature: Signature?
    private var handler: (@Sendable () -> Void)?
    private var pendingNotification: DispatchWorkItem?
    private var started = false

    public init(debounce: TimeInterval = 0.15) {
        self.debounce = debounce
    }

    public func start(onChange: @escaping @Sendable () -> Void) {
        lock.lock()
        handler = onChange
        guard !started else { lock.unlock(); return }
        started = true
        lock.unlock()

        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let signature = Signature(path)
            self.lock.lock()
            let previous = self.lastSignature
            guard previous != signature else {
                self.lock.unlock()
                return
            }
            self.lastSignature = signature
            self.pendingNotification?.cancel()
            self.pendingNotification = nil
            guard previous != nil, signature.satisfied, let notify = self.handler else {
                self.lock.unlock()
                return
            }
            let work = DispatchWorkItem { notify() }
            self.pendingNotification = work
            let delay = self.debounce
            self.lock.unlock()
            self.queue.asyncAfter(deadline: .now() + delay, execute: work)
        }
        monitor.start(queue: queue)
    }

    public func cancel() {
        monitor.cancel()
        lock.lock()
        started = false
        handler = nil
        lastSignature = nil
        pendingNotification?.cancel()
        pendingNotification = nil
        lock.unlock()
    }
}
