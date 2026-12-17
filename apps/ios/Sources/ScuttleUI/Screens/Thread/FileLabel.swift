import SwiftUI

struct FileLabel: View {
    let name: String
    let size: String?
    var removable = false
    @Environment(\.palette) private var palette

    var body: some View {
        HStack(spacing: 10) {
            ScuttleIcon(.file, size: 24)
                .foregroundStyle(palette.accentText)

            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: name)
                    .font(.geist(size: 15, weight: .medium))
                    .foregroundStyle(palette.fg)
                    .lineLimit(2)
                    .truncationMode(.middle)

                if let size {
                    Text(size).font(.geist(size: 13)).foregroundStyle(palette.fgMuted)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.trailing, removable ? 28 : 0)
        .frame(width: 210, height: removable ? 88 : 76, alignment: .leading)
        .background(palette.bubble, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
