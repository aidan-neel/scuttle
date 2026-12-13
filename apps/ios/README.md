# Scuttle for iOS

Native Swift 6 + SwiftUI iOS client for Scuttle with iOS 26 Liquid Glass chrome (and an iOS 18 `.ultraThinMaterial` fallback) and sub-30ms dual-path Scuttle Connect networking.

## Open in Xcode (iPhone / Simulator)

1. Open `apps/ios/Scuttle.xcodeproj` in Xcode 16+ on macOS.
2. Select the `Scuttle` scheme, pick your development team under **Signing & Capabilities**, and press **Cmd+R** to run on your iPhone or Simulator.
   - If Xcode prompts that the iOS Simulator platform is not installed, run `xcodebuild -downloadPlatform iOS` once.
   - On iOS 26 SDK (Xcode 26 / Swift 6.2+), `LiquidGlass.swift` automatically activates native `.glassEffect()` and `GlassEffectContainer` capsules.

## CLI Tests & Snapshots (macOS)

```bash
cd apps/ios
swift test -c release
swift run ScuttleSnapshotter /tmp/scuttle-ios-snaps
```
