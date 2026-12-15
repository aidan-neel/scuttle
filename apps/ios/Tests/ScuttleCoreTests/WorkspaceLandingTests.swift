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
