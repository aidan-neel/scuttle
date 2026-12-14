# Scuttle for iOS

Native Swift 6 and SwiftUI client for Scuttle. The inbox, conversation header and composer use opaque theme colors, hairline separators and visible press feedback.

## Open in Xcode (iPhone / Simulator)

1. Open `apps/ios/Scuttle.xcodeproj` in Xcode 16+ on macOS.
2. Select the `Scuttle` scheme, pick your development team under **Signing & Capabilities**, and press **Cmd+R** to run on your iPhone or Simulator.
   - If Xcode prompts that the iOS Simulator platform is not installed, run `xcodebuild -downloadPlatform iOS` once.

## CLI Tests & Snapshots (macOS)

```bash
cd apps/ios
swift test -c release
swift run ScuttleSnapshotter /tmp/scuttle-ios-snaps
```

## Check interactions in Simulator

After installing the app from Xcode, open the sample workspace on a booted simulator.

```bash
xcrun simctl launch --terminate-running-process booted dev.scuttle.ios --preview-fixtures
```

- Tap **New bot** briefly, then hold and release a color swatch. Look for a visible press and release. Drag off a control before releasing to check cancellation.
- Open **New thread**, type a draft, and switch machines. The draft should stay visible. Open the model picker, star a model, filter by provider, and check the selected model and effort above the input.
- Test live sends in a normal launch against a test server. The fixture launch skips live socket updates. Send a message, wait for the reply, then type another message and swipe back. Reopen the same thread and check that the unsent text returns.

Use a physical phone to check haptic feedback.
