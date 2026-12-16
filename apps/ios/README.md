# Scuttle for iOS

Native Swift 6 and SwiftUI client for Scuttle. Build with Xcode 26 or later to use Liquid Glass on iOS 26. Older systems use a material background. Reduce Transparency gives floating controls a solid fill.

## Open in Xcode (iPhone / Simulator)

1. Open `apps/ios/Scuttle.xcodeproj` in Xcode 16+ on macOS.
2. Select the `Scuttle` scheme, pick your development team under **Signing & Capabilities**, and press **Cmd+R** to run on your iPhone or Simulator.
   - If Xcode prompts that the iOS Simulator platform is not installed, run `xcodebuild -downloadPlatform iOS` once.

## Connect

Sign in to the same Connect account on each machine. Pull down in the drawer or Environments to refresh bots, threads, machines and settings; it resets stale connections and picks the best route again. The app also reconnects when it becomes active or the network path changes. A machine can report its heartbeat while its relay is down. If you see **No relay**, update or restart Scuttle on that machine.

Each machine serves its own workspace. Previously loaded conversations can appear from cache while it reconnects. Connect stores shared preferences separately. The mobile app edits theme, active-turn behavior, turn notifications and model favorites. It preserves desktop-only preferences and keeps haptics and the performance HUD local.

## Messaging

The connected machine runs each conversation and manages queued turns. You can leave the app after a send is confirmed. If delivery is uncertain, check the thread before retrying. The phone keeps unsent drafts and never resubmits them automatically.

Hold a message to copy that bubble, or hold a code block to copy its contents. Paste in the composer using the iOS editing menu. Tap **Worked for** to inspect completed steps. Reduce Motion disables the shimmer, typing wave and staggered delivery.

## Usage

In **Usage & Limits**, tap a bar or drag across the chart to inspect a period on the current machine. Tap the same bar again to clear the selection. Choose a provider to filter, then tap its name above the chart to clear the filter.

In a bot or worker conversation, open **Usage** from the conversation menu. Each bar represents a loaded turn. Select one to see its model, token split and reported cost or duration. The phone only totals measurements the server returns.

## UI resources

The Swift package includes Geist and Geist Mono from `geist` 1.10.0 and vector assets from the web app’s `@mynaui/icons-react` package. Licenses are in `Sources/ScuttleUI/Resources`. Keep the app and Swift package resource bundle identifiers distinct when installing a test build.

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
- Swipe right from the left edge to reveal the drawer. Search for a thread, cancel, then tap **New bot**. The plus and label should ease down together before the sheet opens. Try a quick tap and a long hold on the drawer and Settings buttons. A hold should release without another pause. Hold and release a color swatch. Look for a visible press and release. Drag off a control before releasing to check cancellation.
- With search results and the keyboard visible, tap the exposed chat edge. Slowly drag the drawer open again. The first visible rows should already be the full list, the keyboard should stay down and the drawer should keep moving forward on release. Cancel a short drag in each direction and check that it returns smoothly.
- Scroll to a bot near the end of a long list. Open its chat, then slowly drag the drawer open. Repeat after finding the bot with Search. The search keyboard should stay closed and the selected bot should be highlighted at the top of Bots. Repeat with a bot that appears on two machines.
- Hold the blank side of a bot or thread row. Open **Profile**, then check **Rename** and **Delete** using a disposable conversation. Cancel deletion first and confirm the row stays in place. Editing a bot’s name or avatar should update the open chat on the same machine.
- Tap the visible edge of the conversation to close the drawer. **New thread** in the drawer or conversation header should open a fresh draft with the keyboard up.
- With a linked computer offline, tap **Reconnect** twice. The card and its buttons should stay in place throughout each check. Reconnect, retry, and watch for one fade into the greeting without another error in between. In the drawer, losing the connection should show a notice above Search without moving the conversation rows. Pull down in the drawer or tap Reconnect on an environment row to force a fresh transport check.
- Sign in with an account that has no linked computers. Check that setup replaces the project picker and composer. Open pairing, server URL, and Settings. Tap **Check again** before and after signing in to Scuttle on a computer. A failed request should offer a retry. A linked computer should open the workspace.
- Test live sends in a normal launch against a test server. The fixture launch skips live socket updates. Send a message, wait for the reply, then type another message and swipe back. Reopen the same thread and check that the unsent text returns.

On a physical phone, swipe the drawer open and closed, then open it and tap the exposed chat edge. Each completed action should give one light tick. Cancel a short swipe and check that it stays silent. Turn haptics off and repeat to verify silence.

On pull requests that change the iOS app, the iOS 26 simulator job uploads a launch screenshot as `ios-26-preview`.
