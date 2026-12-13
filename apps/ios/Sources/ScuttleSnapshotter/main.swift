#if os(macOS)
import AppKit
import ScuttleCore
import ScuttleUI
import SwiftUI

enum SnapshotError: Error, CustomStringConvertible {
    case renderFailed(String)
    case encodeFailed(String)

    var description: String {
        switch self {
        case .renderFailed(let name): "ImageRenderer produced no image for \(name)"
        case .encodeFailed(let name): "Could not encode \(name) as PNG"
        }
    }
}

@MainActor
enum SnapshotRenderer {
    private static let scale: CGFloat = 3

    static func renderAll(to directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let populated = PreviewFixtures.makePopulatedStore()
        let signedOut = ScuttleStore(cache: MemoryCache(), enableSockets: false)
        signedOut.auth = .signedOut

        let shots: [(name: String, store: ScuttleStore, scene: ScuttleSnapshotScene)] = [
            ("01-login.png", signedOut, .login),
            ("02-inbox.png", populated, .inbox),
            ("03-thread.png", populated, .thread(threadId: "thread-ada")),
            ("04-machines.png", populated, .machines),
            ("05-settings.png", populated, .settings),
        ]

        for shot in shots {
            let url = directory.appendingPathComponent(shot.name)
            try render(ScuttleSnapshotView(store: shot.store, scene: shot.scene), named: shot.name, to: url)
            print("wrote \(url.path)")
        }
    }

    static func renderAppIcon(to url: URL) throws {
        let icon = ZStack {
            LinearGradient(
                colors: [Color(red: 0.165, green: 0.165, blue: 0.180), Color(red: 0.071, green: 0.071, blue: 0.078)],
                startPoint: .top,
                endPoint: .bottom
            )
            ScuttleMarkView(size: 700, color: Color(red: 0.941, green: 0.941, blue: 0.941))
        }
        .frame(width: 1024, height: 1024)

        let renderer = ImageRenderer(content: icon)
        renderer.scale = 1
        renderer.isOpaque = true
        renderer.proposedSize = ProposedViewSize(width: 1024, height: 1024)

        guard let image = renderer.cgImage else { throw SnapshotError.renderFailed("AppIcon.png") }
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
            throw SnapshotError.encodeFailed("AppIcon.png")
        }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try png.write(to: url, options: .atomic)
        print("wrote \(url.path)")
    }

    private static func render(_ view: ScuttleSnapshotView, named name: String, to url: URL) throws {
        let renderer = ImageRenderer(content: view)
        renderer.scale = scale
        renderer.proposedSize = ProposedViewSize(ScuttleSnapshotView.canvasSize)

        guard let image = renderer.cgImage else { throw SnapshotError.renderFailed(name) }
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
            throw SnapshotError.encodeFailed(name)
        }
        try png.write(to: url, options: .atomic)
    }
}

let arguments = CommandLine.arguments
guard arguments.count > 1 else {
    FileHandle.standardError.write(Data("usage: ScuttleSnapshotter <output-directory> | --app-icon <output-png>\n".utf8))
    exit(64)
}

do {
    try MainActor.assumeIsolated {
        if arguments[1] == "--app-icon", arguments.count > 2 {
            try SnapshotRenderer.renderAppIcon(to: URL(fileURLWithPath: arguments[2]))
        } else {
            let outputDirectory = URL(fileURLWithPath: arguments[1], isDirectory: true)
            try SnapshotRenderer.renderAll(to: outputDirectory)
        }
    }
} catch {
    FileHandle.standardError.write(Data("snapshot failed: \(error)\n".utf8))
    exit(1)
}
#else
print("ScuttleSnapshotter renders with AppKit and only runs on macOS.")
#endif
