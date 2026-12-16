import Foundation

extension ScuttleStore {
    func makeConnectionState(for env: LinkedEnvironment, workspace: WorkspaceSnapshot?) -> EnvironmentConnectionState {
        let transport = TransportTelemetry(
            route: env.isOnline ? .connecting : .offline,
            directURL: env.reachability,
            relayAvailable: env.relayConnected == true
        )
        var state = EnvironmentConnectionState(
            environmentId: env.id,
            transport: transport,
            workspace: workspace,
            refreshing: false,
            activeThreads: 0,
            unreadApprovals: 0
        )
        updateWorkspaceCounts(&state)
        return state
    }

    func updateWorkspaceCounts(_ state: inout EnvironmentConnectionState) {
        guard let ws = state.workspace else {
            state.activeThreads = 0
            state.unreadApprovals = 0
            return
        }
        var active = 0
        var approvals = 0
        for thread in ws.threads where thread.archivedAt == nil {
            if thread.status.isRunning {
                active += 1
            } else if thread.status.isNeedsInput {
                approvals += 1
            }
        }
        state.activeThreads = active
        state.unreadApprovals = approvals
    }

    func persistEncoded<T: Encodable & Sendable>(_ value: T, forKey key: String) {
        cacheWriter.write(value, forKey: key)
    }

    func persistRawData(_ data: Data, forKey key: String) {
        cacheWriter.writeData(data, forKey: key)
    }

    func flushCacheWrites() async {
        await cacheWriter.flush()
    }

    func upsert<T: Identifiable>(_ array: inout [T], _ item: T, prepend: Bool = false) {
        if let idx = array.firstIndex(where: { $0.id == item.id }) {
            array[idx] = item
        } else if prepend {
            array.insert(item, at: 0)
        } else {
            array.append(item)
        }
    }
}
