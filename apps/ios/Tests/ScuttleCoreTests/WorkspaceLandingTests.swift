import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct WorkspaceLandingTests {
    @Test func firstLoginWaitsForDiscoveryAndSeparatesFailuresFromEmptyAccounts() {
        let store = PreviewFixtures.makePopulatedStore()
        store.environments = []
        store.environmentsLoading = true
        #expect(WorkspaceLanding(store) == .checking)

        store.environmentsLoading = false
        #expect(WorkspaceLanding(store) == .setup)

        store.environmentsError = "Timed out"
        #expect(WorkspaceLanding(store) == .failed)
    }

    @Test func failedDiscoveryKeepsRetryVisibleWhileCheckingAgain() {
        let store = PreviewFixtures.makePopulatedStore()
        store.environments = []
        store.environmentsError = "Timed out"

        #expect(WorkspaceLanding(store) == .failed)
        store.environmentsLoading = true
        #expect(WorkspaceLanding(store) == .failed)
    }

    @Test func linkedComputersKeepTheirWorkspaceEvenWhileOfflineOrRefreshing() {
        let store = PreviewFixtures.makePopulatedStore()
        let machines = store.environments
        store.environments = []
        #expect(WorkspaceLanding(store) == .setup)

        store.environments = machines
        store.connections = [:]
        store.environmentsLoading = true
        #expect(WorkspaceLanding(store) == .workspace)

        store.environmentsLoading = false
        store.environmentsError = "Timed out"
        #expect(WorkspaceLanding(store) == .workspace)
    }

    @Test func retryKeepsOfflineStateUntilAWorkspaceArrives() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let machine = try #require(store.activeEnvironment)
        store.environments = [machine]
        var state = store.makeConnectionState(for: machine, workspace: nil)
        state.transport = TransportTelemetry(route: .offline)
        state.lastError = "Offline"
        store.connections[machine.id] = state

        #expect(WorkspaceAvailability(store) == .unavailable)
        store.hasCheckedEnvironments = true
        store.environmentsLoading = true
        store.connections[machine.id]?.refreshing = true
        #expect(WorkspaceAvailability(store) == .unavailable)

        store.connections[machine.id]?.transport = TransportTelemetry(route: .relay)
        #expect(WorkspaceAvailability(store) == .unavailable)
        store.connections[machine.id]?.workspace = WorkspaceSnapshot()
        store.connections[machine.id]?.lastError = nil
        #expect(WorkspaceAvailability(store) == .available)
    }

    @Test func firstLoadAndCachedRefreshDoNotReportOutages() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let machine = try #require(store.activeEnvironment)
        store.environments = [machine]
        store.environmentsLoading = true
        store.connections[machine.id] = store.makeConnectionState(for: machine, workspace: nil)
        #expect(WorkspaceAvailability(store) == .checking)

        store.connections[machine.id]?.workspace = WorkspaceSnapshot()
        store.connections[machine.id]?.refreshing = true
        #expect(WorkspaceAvailability(store) == .available)

        store.environments = []
        store.hasCheckedEnvironments = true
        #expect(WorkspaceLanding(store) == .setup)
    }

    @Test func firstPairingEntersTheNewWorkspaceWithoutASecondSelection() async throws {
        let sample = PreviewFixtures.makePopulatedStore()
        let machine = try #require(sample.environments.first)
        let response = try JSONEncoder().encode(PairApproveResponse(environment: machine))
        let transport = MockTransport { request in
            guard request.url?.path == "/v1/environments/pair/approve" else {
                throw URLError(.notConnectedToInternet)
            }
            return HTTPResponseData(statusCode: 200, data: response)
        }
        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        store.auth = sample.auth

        _ = try await store.approvePairing(code: "ABCD-2345")
        #expect(store.activeEnvironmentId == machine.id)
        #expect(WorkspaceLanding(store) == .workspace)
    }
}
