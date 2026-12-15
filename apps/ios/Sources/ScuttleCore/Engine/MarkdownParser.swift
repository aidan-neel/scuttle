import Darwin
import Foundation
import os

public enum MarkdownBlock: Sendable, Equatable, Identifiable {
    case paragraph(id: Int, text: String)
    case heading(id: Int, level: Int, text: String)
    case code(id: Int, language: String, code: String)
    case list(id: Int, items: [String])
    case quote(id: Int, text: String)

    public var id: Int {
        switch self {
        case .paragraph(let id, _),
             .heading(let id, _, _),
             .code(let id, _, _),
             .list(let id, _),
             .quote(let id, _):
            return id
        }
    }
}

public enum MarkdownParser {
    private struct StreamSlot {
        var lastText: String
        var lastBlocks: [MarkdownBlock]
        var checkpointOffset: Int
        var stableBlocks: [MarkdownBlock]
    }

    private struct CacheState {
        var staticCache: [String: [MarkdownBlock]] = [:]
        var staticOrder: [String] = []
        var maxStaticByteCount = 0
        var streamSlots: [StreamSlot] = []
    }

    private static let maxStaticEntries = 128
    private static let maxStreamSlots = 4
    private static let cacheState = OSAllocatedUnfairLock(initialState: CacheState())

    public static func clearCache() {
        cacheState.withLock { state in
            state.staticCache.removeAll(keepingCapacity: true)
            state.staticOrder.removeAll(keepingCapacity: true)
            state.maxStaticByteCount = 0
            state.streamSlots.removeAll(keepingCapacity: true)
        }
    }

    private enum CacheLookup {
        case hit([MarkdownBlock])
        case incremental(offset: Int, stableBlocks: [MarkdownBlock], slotIndex: Int)
        case miss
    }

    public static func parse(_ text: String) -> [MarkdownBlock] {
        guard !text.isEmpty else { return [] }

        let byteCount = text.utf8.count
        let lookup: CacheLookup = cacheState.withLock { state in
            for i in state.streamSlots.indices {
                let slot = state.streamSlots[i]
                if slot.lastText.utf8.count == byteCount && slot.lastText == text {
                    if i != 0 {
                        let hit = state.streamSlots.remove(at: i)
                        state.streamSlots.insert(hit, at: 0)
                    }
                    return .hit(slot.lastBlocks)
                }
            }

            if byteCount <= state.maxStaticByteCount, let hit = state.staticCache[text] {
                return .hit(hit)
            }

            for i in state.streamSlots.indices {
                let slot = state.streamSlots[i]
                let offset = slot.checkpointOffset
                if offset > 0 && byteCount > offset && utf8PrefixEquals(text, slot.lastText, length: offset) {
                    return .incremental(offset: offset, stableBlocks: slot.stableBlocks, slotIndex: i)
                }
            }
            return .miss
        }

        let parsed: ParseResult
        let matchedSlotIndex: Int?
        switch lookup {
        case .hit(let blocks):
            return blocks
        case .incremental(let offset, let stableBlocks, let slotIndex):
            parsed = parseDocument(text, startOffset: offset, initialBlocks: stableBlocks)
            matchedSlotIndex = slotIndex
        case .miss:
            parsed = parseDocument(text, startOffset: 0, initialBlocks: [])
            matchedSlotIndex = nil
        }

        let stableBlocks: [MarkdownBlock]
        if parsed.stableBlockCount == parsed.blocks.count {
            stableBlocks = parsed.blocks
        } else if parsed.stableBlockCount == 0 {
            stableBlocks = []
        } else {
            stableBlocks = Array(parsed.blocks.prefix(parsed.stableBlockCount))
        }

        let newSlot = StreamSlot(
            lastText: text,
            lastBlocks: parsed.blocks,
            checkpointOffset: parsed.checkpointOffset,
            stableBlocks: stableBlocks
        )

        cacheState.withLock { state in
            if let slotIndex = matchedSlotIndex, slotIndex < state.streamSlots.count {
                state.streamSlots.remove(at: slotIndex)
            } else if state.streamSlots.count >= maxStreamSlots {
                state.streamSlots.removeLast()
            }
            state.streamSlots.insert(newSlot, at: 0)

            if matchedSlotIndex == nil {
                if state.staticCache[text] == nil {
                    if state.staticOrder.count >= maxStaticEntries {
                        let evicted = state.staticOrder.removeFirst()
                        state.staticCache.removeValue(forKey: evicted)
                    }
                    state.staticOrder.append(text)
                }
                state.staticCache[text] = parsed.blocks
                if byteCount > state.maxStaticByteCount {
                    state.maxStaticByteCount = byteCount
                }
            }
        }

        return parsed.blocks
    }

    public static func messageBlocks(_ text: String, complete: Bool) -> [(block: MarkdownBlock, source: String)] {
        let parsed = parseDocument(text, startOffset: 0, initialBlocks: [])
        let count = complete ? parsed.blocks.count : parsed.stableBlockCount
        let bytes = text.utf8
        var start = bytes.startIndex

        return parsed.blocks.prefix(count).map { block in
            let end = bytes.index(bytes.startIndex, offsetBy: parsed.ends[block.id])
            let source = String(decoding: bytes[start..<end], as: UTF8.self)
            start = end
            return (block, source.trimmingCharacters(in: .newlines))
        }
    }

    private struct ParseResult {
        let ends: [Int]
        let blocks: [MarkdownBlock]
        let checkpointOffset: Int
        let stableBlockCount: Int
    }

    private static func utf8PrefixEquals(_ lhs: String, _ rhs: String, length: Int) -> Bool {
        let fast = lhs.utf8.withContiguousStorageIfAvailable { lBuf -> Bool? in
            rhs.utf8.withContiguousStorageIfAvailable { rBuf -> Bool in
                guard lBuf.count >= length, rBuf.count >= length,
                      let lBase = lBuf.baseAddress, let rBase = rBuf.baseAddress
                else { return false }
                return memcmp(lBase, rBase, length) == 0
            }
        }
        if let fast, let result = fast {
            return result
        }
        var li = lhs.utf8.startIndex
        var ri = rhs.utf8.startIndex
        for _ in 0..<length {
            if lhs.utf8[li] != rhs.utf8[ri] { return false }
            li = lhs.utf8.index(after: li)
            ri = rhs.utf8.index(after: ri)
        }
        return true
    }

    private static func parseDocument(
        _ text: String,
        startOffset: Int,
        initialBlocks: [MarkdownBlock]
    ) -> ParseResult {
        if let result = text.utf8.withContiguousStorageIfAvailable({ buf in
            parseUTF8Buffer(buf, startOffset: startOffset, initialBlocks: initialBlocks)
        }) {
            return result
        }
        let copied = Array(text.utf8)
        return copied.withUnsafeBufferPointer { buf in
            parseUTF8Buffer(buf, startOffset: startOffset, initialBlocks: initialBlocks)
        }
    }

    private static func parseUTF8Buffer(
        _ buf: UnsafeBufferPointer<UInt8>,
        startOffset: Int,
        initialBlocks: [MarkdownBlock]
    ) -> ParseResult {
        let count = buf.count
        var blocks = initialBlocks
        var pos = startOffset
        var ends: [Int] = []
        var nextId = blocks.count
        var checkpointOffset = startOffset
        var stableBlockCount = blocks.count

        var paraActive = false
        var paraStart = 0
        var paraEnd = 0
        var paraHasCR = false
        var paraScratch: [UInt8] = []

        var quoteLines: [String] = []
        var listItems: [String] = []

        var inFence = false
        var fenceLang = ""
        var fenceHasLines = false
        var fenceStart = 0
        var fenceEnd = 0
        var fenceHasCR = false
        var fenceScratch: [UInt8] = []

        func appendParagraphLine(start: Int, end: Int) {
            if !paraActive {
                paraActive = true
                paraStart = start
                paraEnd = end
                paraHasCR = false
            } else if !paraHasCR && start == paraEnd + 1 && buf[paraEnd] == 0x0A {
                paraEnd = end
            } else {
                if !paraHasCR {
                    paraHasCR = true
                    paraScratch.removeAll(keepingCapacity: true)
                    paraScratch.append(contentsOf: buf[paraStart..<paraEnd])
                }
                paraScratch.append(0x0A)
                paraScratch.append(contentsOf: buf[start..<end])
            }
        }

        func appendFenceLine(start: Int, end: Int) {
            if !fenceHasLines {
                fenceHasLines = true
                fenceStart = start
                fenceEnd = end
                fenceHasCR = false
            } else if !fenceHasCR && start == fenceEnd + 1 && buf[fenceEnd] == 0x0A {
                fenceEnd = end
            } else {
                if !fenceHasCR {
                    fenceHasCR = true
                    fenceScratch.removeAll(keepingCapacity: true)
                    fenceScratch.append(contentsOf: buf[fenceStart..<fenceEnd])
                }
                fenceScratch.append(0x0A)
                fenceScratch.append(contentsOf: buf[start..<end])
            }
        }

        func flushParagraph() {
            guard paraActive else { return }
            let content = paraHasCR
                ? String(decoding: paraScratch, as: UTF8.self)
                : String(decoding: buf[paraStart..<paraEnd], as: UTF8.self)
            ends.append(pos)
            blocks.append(.paragraph(id: nextId, text: content))
            nextId += 1
            paraActive = false
            paraHasCR = false
        }

        func flushQuote() {
            guard !quoteLines.isEmpty else { return }
            ends.append(pos)
            blocks.append(.quote(id: nextId, text: quoteLines.joined(separator: "\n")))
            nextId += 1
            quoteLines.removeAll(keepingCapacity: true)
        }

        func flushList() {
            guard !listItems.isEmpty else { return }
            ends.append(pos)
            blocks.append(.list(id: nextId, items: listItems))
            nextId += 1
            listItems.removeAll(keepingCapacity: true)
        }

        func flushAll() {
            flushParagraph()
            flushQuote()
            flushList()
        }

        while true {
            let nlIdx = findNewline(in: buf, from: pos, count: count)
            let hasNewline = nlIdx != nil
            let rawEnd = nlIdx ?? count
            let lineEnd = (rawEnd > pos && buf[rawEnd - 1] == 0x0D) ? (rawEnd - 1) : rawEnd
            let trimmedStart = skipLeadingSpaces(in: buf, from: pos, to: lineEnd)
            let trimmedEmpty = trimmedStart == lineEnd

            if inFence {
                if hasThreeBackticks(in: buf, at: trimmedStart, limit: lineEnd) {
                    let code: String
                    if !fenceHasLines {
                        code = ""
                    } else if fenceHasCR {
                        code = String(decoding: fenceScratch, as: UTF8.self)
                    } else {
                        code = String(decoding: buf[fenceStart..<fenceEnd], as: UTF8.self)
                    }
                    ends.append(rawEnd)
                    blocks.append(.code(id: nextId, language: fenceLang, code: code))
                    nextId += 1
                    fenceHasLines = false
                    fenceHasCR = false
                    fenceLang = ""
                    inFence = false
                    if hasNewline {
                        checkpointOffset = rawEnd + 1
                        stableBlockCount = blocks.count
                    }
                } else {
                    appendFenceLine(start: pos, end: lineEnd)
                }
            } else if hasThreeBackticks(in: buf, at: trimmedStart, limit: lineEnd) {
                flushAll()
                inFence = true
                fenceHasLines = false
                fenceHasCR = false
                fenceLang = decodeTrimmedSpaces(buf, from: trimmedStart + 3, to: lineEnd)
            } else if trimmedEmpty {
                flushAll()
                if hasNewline {
                    checkpointOffset = rawEnd + 1
                    stableBlockCount = blocks.count
                }
            } else if let heading = parseHeading(buf, from: pos, to: lineEnd) {
                flushAll()
                ends.append(rawEnd)
                blocks.append(.heading(id: nextId, level: heading.level, text: heading.text))
                nextId += 1
            } else if buf[trimmedStart] == 0x3E {
                flushParagraph()
                flushList()
                var bodyStart = trimmedStart + 1
                if bodyStart < lineEnd && buf[bodyStart] == 0x20 {
                    bodyStart += 1
                }
                quoteLines.append(String(decoding: buf[bodyStart..<lineEnd], as: UTF8.self))
            } else if let item = parseListItem(buf, from: trimmedStart, to: lineEnd) {
                flushParagraph()
                flushQuote()
                listItems.append(item)
            } else {
                flushQuote()
                flushList()
                appendParagraphLine(start: pos, end: lineEnd)
            }

            if let nlIdx {
                pos = nlIdx + 1
            } else {
                pos = count
                break
            }
        }

        if inFence {
            let code: String
            if !fenceHasLines {
                code = ""
            } else if fenceHasCR {
                code = String(decoding: fenceScratch, as: UTF8.self)
            } else {
                code = String(decoding: buf[fenceStart..<fenceEnd], as: UTF8.self)
            }
            ends.append(count)
            blocks.append(.code(id: nextId, language: fenceLang, code: code))
        } else {
            flushAll()
        }

        return ParseResult(
            ends: ends,
            blocks: blocks,
            checkpointOffset: checkpointOffset,
            stableBlockCount: stableBlockCount
        )
    }

    private static func findNewline(in buf: UnsafeBufferPointer<UInt8>, from pos: Int, count: Int) -> Int? {
        guard pos < count, let base = buf.baseAddress else { return nil }
        guard let found = memchr(base.advanced(by: pos), 0x0A, count - pos) else { return nil }
        return base.distance(to: found.assumingMemoryBound(to: UInt8.self))
    }

    private static func skipLeadingSpaces(in buf: UnsafeBufferPointer<UInt8>, from start: Int, to end: Int) -> Int {
        var i = start
        while i < end {
            let b = buf[i]
            if b == 0x20 || b == 0x09 {
                i += 1
            } else {
                break
            }
        }
        return i
    }

    private static func hasThreeBackticks(in buf: UnsafeBufferPointer<UInt8>, at pos: Int, limit: Int) -> Bool {
        pos + 3 <= limit && buf[pos] == 0x60 && buf[pos + 1] == 0x60 && buf[pos + 2] == 0x60
    }

    private static func decodeTrimmedSpaces(_ buf: UnsafeBufferPointer<UInt8>, from start: Int, to end: Int) -> String {
        var lo = start
        var hi = end
        while lo < hi && (buf[lo] == 0x20 || buf[lo] == 0x09) { lo += 1 }
        while hi > lo && (buf[hi - 1] == 0x20 || buf[hi - 1] == 0x09) { hi -= 1 }
        guard lo < hi else { return "" }
        if buf[lo] >= 0x80 || buf[hi - 1] >= 0x80 {
            return String(decoding: buf[lo..<hi], as: UTF8.self).trimmingCharacters(in: .whitespaces)
        }
        return String(decoding: buf[lo..<hi], as: UTF8.self)
    }

    private static func parseHeading(
        _ buf: UnsafeBufferPointer<UInt8>,
        from start: Int,
        to end: Int
    ) -> (level: Int, text: String)? {
        guard start < end && buf[start] == 0x23 else { return nil }
        var level = 0
        var i = start
        while level < 3 && i < end && buf[i] == 0x23 {
            level += 1
            i += 1
        }
        guard i < end && buf[i] == 0x20 else { return nil }
        let title = decodeTrimmedSpaces(buf, from: i + 1, to: end)
        guard !title.isEmpty else { return nil }
        return (level, title)
    }

    private static func parseListItem(
        _ buf: UnsafeBufferPointer<UInt8>,
        from start: Int,
        to end: Int
    ) -> String? {
        guard end - start >= 2 else { return nil }
        let first = buf[start]
        let second = buf[start + 1]
        if (first == 0x2D || first == 0x2A || first == 0x2B) && second == 0x20 {
            return decodeTrimmedSpaces(buf, from: start + 2, to: end)
        }

        var i = start
        var digits = 0
        while digits < 4 && i < end && buf[i] >= 0x30 && buf[i] <= 0x39 {
            digits += 1
            i += 1
        }
        if digits > 0 && i + 1 < end && (buf[i] == 0x2E || buf[i] == 0x29) && buf[i + 1] == 0x20 {
            return decodeTrimmedSpaces(buf, from: i + 2, to: end)
        }
        return nil
    }
}
