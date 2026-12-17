import ImageIO
import ScuttleCore
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import PhotosUI
#endif

enum PhotoError: LocalizedError {
    case unreadable

    var errorDescription: String? { "Couldn’t read that photo. Choose another image." }
}

enum PhotoDecoder {
    static func prepare(_ data: Data, name: String? = nil) async throws -> PhotoUpload {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let type = CGImageSourceGetType(source) as String? else { throw PhotoError.unreadable }

        let formats: [String: PhotoUpload.Format] = [
            UTType.png.identifier: .png, UTType.jpeg.identifier: .jpeg,
            UTType.gif.identifier: .gif, UTType.webP.identifier: .webp
        ]
        if let format = formats[type], data.count <= AttachmentUpload.limit {
            if let name {
                return AttachmentUpload(data: data, name: name, mimeType: "image/\(format.rawValue)")
            }
            return PhotoUpload(data: data, format: format)
        }

        let image = try thumbnail(data, limit: 3072)
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw PhotoError.unreadable }

        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw PhotoError.unreadable }

        return PhotoUpload(data: output as Data, format: .jpeg)
    }

    static func preview(_ data: Data, limit: Int) async throws -> CGImage {
        try thumbnail(data, limit: limit)
    }

    private static func thumbnail(_ data: Data, limit: Int) throws -> CGImage {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: limit
        ]
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw PhotoError.unreadable }

        return image
    }
}

#if os(iOS)
struct PhotoPickerSheet: View {
    let limit: Int
    let attach: ([PhotosPickerItem]) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.palette) private var palette
    @State private var selection: [PhotosPickerItem] = []

    var body: some View {
        PhotosPicker(
            selection: $selection, maxSelectionCount: limit, selectionBehavior: .continuousAndOrdered,
            matching: .images, preferredItemEncoding: .current
        ) { Text("Photos") }
        .photosPickerStyle(.inline)
        .photosPickerAccessoryVisibility(.hidden, edges: [.top, .bottom])
        .photosPickerDisabledCapabilities([.search, .selectionActions])
        .overlay(alignment: .bottom) {
            HStack {
                Button { dismiss() } label: {
                    ScuttleIcon(.chevronLeft).frame(width: 46, height: 46).scuttleGlass(in: Circle())
                }
                .accessibilityLabel("Cancel")
                Spacer()
                if !selection.isEmpty {
                    Button {
                        attach(selection)
                        dismiss()
                    } label: {
                        Text(selection.count == 1 ? "Add 1 photo" : "Add \(selection.count) photos")
                            .font(.geist(size: 17, weight: .medium))
                            .foregroundStyle(palette.canvas)
                            .padding(.horizontal, 20)
                            .frame(height: 46)
                            .background(palette.fg, in: Capsule())
                    }
                }
            }
            .buttonStyle(PressableStyle())
            .padding(.horizontal, 16)
            .padding(.bottom, 28)
        }
    }
}
#endif

struct AttachmentStrip: View {
    @Binding var uploads: [AttachmentUpload]
    let loading: Bool

    var body: some View {
        HorizontalStrip {
            HStack(spacing: 8) {
                ForEach(uploads) { file in
                    ZStack(alignment: .topTrailing) {
                        if file.isImage {
                            PhotoTile(id: file.id.uuidString, size: 88) { file.data }
                        } else {
                            FileLabel(name: file.name, size: file.formattedSize, removable: true)
                        }

                        Button { uploads.removeAll { $0.id == file.id } } label: {
                            ScuttleIcon(.x, size: 16)
                                .foregroundStyle(.black)
                                .frame(width: 24, height: 24)
                                .background(.white, in: Circle())
                                .padding(5)
                                .frame(width: 44, height: 44, alignment: .topTrailing)
                        }
                        .accessibilityLabel("Remove \(file.name)")
                        .buttonStyle(PressableStyle())
                    }
                }
                if loading { ProgressView().frame(width: 88, height: 88) }
            }
            .padding(4)
        }
        .frame(height: 96)
    }
}

struct PhotoTile: View {
    let id: String
    let size: CGFloat
    var fit = false
    let load: @MainActor () async throws -> Data

    @Environment(\.palette) private var palette
    @State private var image: CGImage?
    @State private var failed = false

    private var ratio: CGFloat {
        guard let image else { return 1 }
        return CGFloat(image.width) / CGFloat(image.height)
    }

    var body: some View {
        ZStack {
            palette.chipFill
            if let image {
                Image(decorative: image, scale: 1).resizable().aspectRatio(contentMode: fit ? .fit : .fill)
            } else if failed {
                ScuttleIcon(.image).foregroundStyle(palette.fgMuted)
            } else {
                ProgressView()
            }
        }
        .frame(width: fit ? nil : size, height: fit ? nil : size)
        .frame(maxWidth: size, maxHeight: size)
        .aspectRatio(fit ? ratio : 1, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
        .accessibilityElement()
        .accessibilityLabel(failed ? "Photo unavailable" : "Attached photo")
        .task(id: id) {
            image = nil
            failed = false
            do {
                let data = try await load()
                let decoded = try await PhotoDecoder.preview(data, limit: Int(size * 3))
                try Task.checkCancellation()
                image = decoded
            } catch {
                failed = !Task.isCancelled
            }
        }
    }
}
