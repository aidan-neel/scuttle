import Foundation
import Testing
@testable import ScuttleUI

struct PressTimingTests {
    @Test func quickTapShowsFeedbackBeforeNavigation() {
        let start = ContinuousClock.now
        let lift = start + .milliseconds(40)
        let timing = PressTiming(down: start, lift: lift)

        #expect(timing.navigate > lift)
        #expect(timing.navigate <= start + .milliseconds(120))
        #expect(timing.release > timing.navigate)
    }

    @Test func heldPressReleasesAndNavigatesWithoutAnotherWait() {
        let start = ContinuousClock.now
        let lift = start + .seconds(1)
        let timing = PressTiming(down: start, lift: lift)

        #expect(timing.navigate <= lift)
        #expect(timing.release <= lift)
    }

    @Test func tapInScrollingListShowsFeedbackEvenWhenTouchDownWasSkipped() {
        let lift = ContinuousClock.now
        let timing = PressTiming(down: nil, lift: lift)

        #expect(timing.navigate > lift)
        #expect(timing.release > timing.navigate)
    }
}
