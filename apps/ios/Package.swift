// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ScuttleKit",
    platforms: [
        .iOS(.v18),
        .macOS(.v15),
    ],
    products: [
        .library(name: "ScuttleCore", targets: ["ScuttleCore"]),
        .library(name: "ScuttleUI", targets: ["ScuttleUI"]),
        .executable(name: "ScuttleSnapshotter", targets: ["ScuttleSnapshotter"]),
    ],
    targets: [
        .target(
            name: "ScuttleCore",
            path: "Sources/ScuttleCore"
        ),
        .target(
            name: "ScuttleUI",
            dependencies: ["ScuttleCore"],
            path: "Sources/ScuttleUI",
            resources: [.process("Resources")]
        ),
        .executableTarget(
            name: "ScuttleSnapshotter",
            dependencies: ["ScuttleCore", "ScuttleUI"],
            path: "Sources/ScuttleSnapshotter"
        ),
        .testTarget(
            name: "ScuttleCoreTests",
            dependencies: ["ScuttleCore", "ScuttleUI"],
            path: "Tests/ScuttleCoreTests"
        ),
    ]
)
