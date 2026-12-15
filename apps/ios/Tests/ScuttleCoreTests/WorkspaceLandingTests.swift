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
}
