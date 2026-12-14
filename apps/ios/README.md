# Scuttle for iOS

Native Swift 6 and SwiftUI client for Scuttle. Build with Xcode 26 or later to use Liquid Glass on iOS 26. Older systems use a material background. Reduce Transparency gives floating controls a solid fill.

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

- Launch into a blank draft with a compact composer. Tap the field to expand it. Type a draft and switch machines from the project menu. The draft should stay visible. Open the model picker, star a model, filter by provider, and check the selected model and effort below the input.
- Swipe right from the left edge to reveal the drawer. Search for a thread, cancel, then tap **New bot**. Hold and release a color swatch. Look for a visible press and release. Drag off a control before releasing to check cancellation.
- Tap the visible edge of the conversation to close the drawer. **New thread** in the drawer or conversation header should open a fresh draft with the keyboard up.
- Test live sends in a normal launch against a test server. The fixture launch skips live socket updates. Send a message, wait for the reply, then type another message and swipe back. Reopen the same thread and check that the unsent text returns.

Use a physical phone to check haptic feedback. On pull requests that change the iOS app, the iOS 26 simulator job uploads a launch screenshot as `ios-26-preview`.
