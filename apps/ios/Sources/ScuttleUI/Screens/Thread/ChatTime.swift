import ScuttleCore
import SwiftUI

enum ChatTime {
    static func separator(previous: String?, current: String) -> Date? {
        guard let date = Formatting.parseISO8601(current) else { return nil }
        guard let previous, let prior = Formatting.parseISO8601(previous) else { return date }

        return date.timeIntervalSince(prior) >= 30 * 60 ? date : nil
    }

    static func label(_ date: Date, now: Date, calendar: Calendar = .current) -> String {
        let day: String
        if calendar.isDate(date, inSameDayAs: now) {
            day = "Today"
        } else if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
                  calendar.isDate(date, inSameDayAs: yesterday) {
            day = "Yesterday"
        } else {
            day = date.formatted(Date.FormatStyle(timeZone: calendar.timeZone).weekday(.abbreviated))
        }

        let hour = calendar.component(.hour, from: date)
        let minute = calendar.component(.minute, from: date)
        let time = String(format: "%d:%02d", (hour + 11) % 12 + 1, minute)
        return "\(day) \(time) \(hour < 12 ? "AM" : "PM")"
    }
}

struct TurnTime: View {
    let date: Date
    @Environment(\.palette) private var palette

    var body: some View {
        TimelineView(.everyMinute) { context in
            Text(ChatTime.label(date, now: context.date))
                .font(.geist(.footnote))
                .foregroundStyle(palette.fgSubtle)
                .frame(maxWidth: .infinity)
                .padding(.top, 8)
        }
    }
}

struct OutgoingMessage {
    let prompt: String
    let index: Int
    let uploads: [AttachmentUpload]
    let sent = Date()
    let id = UUID().uuidString
}

struct SendMotion: ViewModifier {
    let sent: Date?
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.isSnapshotRendering) private var snapshot

    func body(content: Content) -> some View {
        if let sent, !snapshot, !reduced {
            TimelineView(.explicit((0...28).map { sent.addingTimeInterval(Double($0) / 60) })) { context in
                let t = min(1, max(0, context.date.timeIntervalSince(sent) / 0.46))
                let remaining = pow(1 - t, 3)
                content
                    .opacity(min(1, t * 3))
                    .scaleEffect(1 - 0.1 * remaining, anchor: .bottomTrailing)
                    .offset(y: 24 * remaining)
            }
        } else {
            content
        }
    }
}

struct SendEntrance: ViewModifier {
    let sent: Date?

    func body(content: Content) -> some View {
        if let sent {
            TimelineView(.explicit((0...16).map { sent.addingTimeInterval(Double($0) / 60) })) { context in
                let t = max(0, min(1, context.date.timeIntervalSince(sent) / 0.26))
                SendLayout(progress: t * t * (3 - 2 * t)) {
                    content
                }
                .clipped()
            }
        } else {
            content
        }
    }
}

private struct SendLayout: Layout {
    let progress: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let row = subviews.first else { return .zero }
        let size = row.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil))
        return CGSize(width: size.width, height: size.height * progress)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: nil))
    }
}
