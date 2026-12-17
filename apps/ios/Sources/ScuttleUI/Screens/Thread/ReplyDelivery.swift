import Foundation
import ScuttleCore

struct ReplyMessage: Identifiable, Equatable {
    let id: Int
    var blocks: [MarkdownBlock]
    var source: String
    let bubble: Bool

    static func parse(_ text: String, complete: Bool) -> [Self] {
        var messages: [Self] = []
        var afterHeading = false

        for (block, source) in MarkdownParser.messageBlocks(text, complete: complete) {
            let joins: Bool
            switch block {
            case .list, .quote: joins = true
            default: joins = afterHeading
            }
            if case .heading = block { afterHeading = true } else { afterHeading = false }

            if case .code = block {
                messages.append(Self(id: block.id, blocks: [block], source: source, bubble: false))
            } else if joins && messages.last?.bubble == true {
                let last = messages.count - 1
                messages[last].blocks.append(block)
                messages[last].source += "\n\n" + source
            } else {
                messages.append(Self(id: block.id, blocks: [block], source: source, bubble: true))
            }
        }

        return messages
    }
}

enum ReplyBoundary: Equatable {
    case tool(String)
    case approval(String)
}

struct ReplyInput: Equatable {
    let text: String
    let status: String
    var boundary: ReplyBoundary?
    var reduced = false

    var running: Bool { status == "running" }

    func splitText(previous: String, previousBoundary: ReplyBoundary?) -> (ready: String, pending: Bool) {
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
        guard running else { return (normalized, false) }
        if let boundary, boundary != previousBoundary { return (normalized, false) }

        var end = normalized.range(of: "\n\n", options: .backwards)?.upperBound ?? normalized.startIndex
        if normalized[..<end].utf8.count < previous.utf8.count && normalized.hasPrefix(previous) {
            end = normalized.index(normalized.startIndex, offsetBy: previous.count)
        }

        let pending = boundary == nil && normalized[end...].contains { !$0.isWhitespace }
        return (String(normalized[..<end]), pending)
    }
}

struct ReplyDelivery {
    private var source = ""
    private var complete = false
    private var live = false
    private var boundary: ReplyBoundary?
    private var messages: [ReplyMessage] = []
    private var count = 0
    private var nextAllowed = Date.distantPast
    private var pending = false
    private(set) var deadline: Date?

    var typing: Bool { pending || deadline != nil }
    var visible: ArraySlice<ReplyMessage> { messages.prefix(count) }

    init(_ input: ReplyInput, now: Date = .now) {
        live = input.running
        update(input, now: now)
    }

    mutating func update(_ input: ReplyInput, now: Date = .now) {
        let (ready, hasPendingText) = input.splitText(previous: source, previousBoundary: boundary)
        pending = hasPendingText
        let finished = !input.running || input.boundary != nil || (complete && ready == source)
        boundary = input.boundary

        if source != ready || complete != finished {
            if !ready.hasPrefix(source.trimmingCharacters(in: .newlines)) {
                count = 0
                nextAllowed = .distantPast
            }
            source = ready
            complete = finished
            messages = ReplyMessage.parse(ready, complete: finished)
            count = min(count, messages.count)
        }

        live = input.running || (live && input.status == "completed")
        let pace = live && input.boundary == nil && !input.reduced
        advance(now: now, pace: pace, running: input.running)
    }

    mutating func tick(at now: Date) {
        guard let deadline, now >= deadline else { return }
        advance(now: now, pace: true, running: !complete)
    }

    private mutating func advance(now: Date, pace: Bool, running: Bool) {
        if !pace {
            count = messages.count
            nextAllowed = .distantPast
        } else if count < messages.count && now >= nextAllowed {
            let length = messages[count].source.utf16.count + (count > 0 ? 2 : 0)
            nextAllowed = now.addingTimeInterval(min(0.9, max(0.35, Double(length) * 0.005)))
            count += 1
        }

        deadline = count < messages.count ? nextAllowed : nil
        if !running && deadline == nil { live = false }
    }
}
