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

struct ReplyInput: Equatable {
    let text: String
    let status: String
    var pause: String?
    var reduced = false

    var running: Bool { status == "running" }

    func readyText(previous: String, previousPause: String?) -> String {
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
        guard running else { return normalized }
        if let pause, pause != previousPause { return normalized }

        let end = normalized.range(of: "\n\n", options: .backwards)?.upperBound ?? normalized.startIndex
        let ready = normalized[..<end]
        if ready.utf8.count < previous.utf8.count && normalized.hasPrefix(previous) { return previous }
        return String(ready)
    }
}

struct ReplyDelivery {
    private var source = ""
    private var complete = false
    private var live = false
    private var pause: String?
    private var messages: [ReplyMessage] = []
    private var count = 0
    private var nextAllowed = Date.distantPast
    private(set) var typing = false
    private(set) var deadline: Date?
    private(set) var firstNew: Int?

    var visible: ArraySlice<ReplyMessage> { messages.prefix(count) }

    init(_ input: ReplyInput, now: Date = .now) {
        live = input.running
        update(input, now: now)
        firstNew = nil
    }

    mutating func update(_ input: ReplyInput, now: Date = .now) {
        let ready = input.readyText(previous: source, previousPause: pause)
        let finished = !input.running || input.pause != nil || (complete && ready == source)
        pause = input.pause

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
        let pace = live && input.pause == nil && !input.reduced
        advance(now: now, pace: pace, paused: input.pause != nil, running: input.running)
    }

    mutating func tick(at now: Date) {
        guard let deadline, now >= deadline else { return }
        advance(now: now, pace: true, paused: false, running: !complete)
    }

    private mutating func advance(now: Date, pace: Bool, paused: Bool, running: Bool) {
        let previous = count

        if !pace {
            count = messages.count
            nextAllowed = .distantPast
        } else if count < messages.count && now >= nextAllowed {
            let length = messages[count].source.utf16.count + (count > 0 ? 2 : 0)
            nextAllowed = now.addingTimeInterval(min(0.9, max(0.35, Double(length) * 0.005)))
            count += 1
        }

        if count > previous { firstNew = previous }
        deadline = count < messages.count ? nextAllowed : nil
        typing = !paused && (running || deadline != nil)
        if !running && !typing { live = false }
    }
}
