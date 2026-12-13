import ScuttleCore
import ScuttleUI
import SwiftUI

@main
struct ScuttleApp: App {
    @State private var store = ScuttleStore()

    var body: some Scene {
        WindowGroup {
            ScuttleRootView(store: store)
                .task { await store.hydrate() }
        }
    }
}
