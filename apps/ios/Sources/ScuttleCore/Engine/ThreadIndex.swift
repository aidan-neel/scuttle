import Darwin
import Foundation

final class ThreadIndex {
    let envId: String
    let generation: UInt64

    private let archivedThreads: [ThreadItem]
    let allThreads: [ThreadItem]
    let needsInputThreads: [ThreadItem]
    let pinnedThreads: [ThreadItem]
    private(set) var liveById: [String: ThreadLive]
    private(set) var activeThreads: [ThreadItem]

    private var activeThreadsDirty = false
    private var searchBuilt = false
    private var searchBlob: [UInt8] = []
    private var threadEndOffsets: [Int] = []
    private var queryCache: [QueryKey: [ThreadItem]] = [:]

    private struct QueryKey: Hashable {
        let needle: String
        let filter: ThreadFilterMode
        let projectId: String?
        let includeArchived: Bool
    }

    init(
        envId: String,
        generation: UInt64,
        workspace: WorkspaceSnapshot,
        liveOverrides: [String: ThreadLive]?
    ) {
        self.envId = envId
        self.generation = generation

        var liveMap: [String: ThreadLive] = [:]
        if let live = workspace.live, !live.isEmpty {
            liveMap.reserveCapacity(live.count + (liveOverrides?.count ?? 0))
            for entry in live {
                liveMap[entry.threadId] = entry
            }
        }
        if let liveOverrides {
            for (id, entry) in liveOverrides {
                liveMap[id] = entry
            }
        }
        self.liveById = liveMap

        let source = workspace.threads
        var sortKeys: [(index: Int, pinned: Bool, updatedAt: String)] = []
        sortKeys.reserveCapacity(source.count)
        var archived: [ThreadItem] = []
        for i in source.indices {
            if source[i].archivedAt != nil {
                archived.append(source[i])
                continue
            }
            let t = source[i]
            sortKeys.append((i, t.pinnedAt != nil, t.updatedAt))
        }

        sortKeys.sort { lhs, rhs in
            if lhs.pinned != rhs.pinned { return lhs.pinned }
            return Self.isGreaterASCIIOrder(lhs.updatedAt, rhs.updatedAt)
        }

        var sorted: [ThreadItem] = []
        sorted.reserveCapacity(sortKeys.count)
        var active: [ThreadItem] = []
        var needsInput: [ThreadItem] = []
        var pinned: [ThreadItem] = []
        for key in sortKeys {
            let thread = source[key.index]
            sorted.append(thread)
            if thread.status.isRunning || liveMap[thread.id]?.isActive == true {
                active.append(thread)
            }
            if thread.status.isNeedsInput {
                needsInput.append(thread)
            }
            if key.pinned {
                pinned.append(thread)
            }
        }

        archivedThreads = archived
        self.allThreads = sorted
        self.activeThreads = active
        self.needsInputThreads = needsInput
        self.pinnedThreads = pinned
    }

    func applyLiveUpdate(_ entry: ThreadLive) {
        let wasActive = liveById[entry.threadId]?.isActive == true
        liveById[entry.threadId] = entry
        if wasActive != entry.isActive {
            activeThreadsDirty = true
            queryCache.removeAll(keepingCapacity: true)
        }
    }

    func threads(for filter: ThreadFilterMode) -> [ThreadItem] {
        switch filter {
        case .all:
            return allThreads
        case .active:
            ensureActiveThreadsFresh()
            return activeThreads
        case .needsInput:
            return needsInputThreads
        case .pinned:
            return pinnedThreads
        }
    }

    func count(for filter: ThreadFilterMode) -> Int {
        threads(for: filter).count
    }

    func filtered(
        query: String, filter: ThreadFilterMode, projectId: String?, includeArchived: Bool = false
    ) -> [ThreadItem] {
        if query.isEmpty && projectId == nil && !includeArchived {
            return threads(for: filter)
        }

        let needle = Self.trimmedLowercased(query)
        if needle.isEmpty && projectId == nil && !includeArchived {
            return threads(for: filter)
        }

        if filter == .active {
            ensureActiveThreadsFresh()
        }

        let key = QueryKey(needle: needle, filter: filter, projectId: projectId, includeArchived: includeArchived)
        if let cached = queryCache[key] {
            return cached
        }

        var result: [ThreadItem]
        if needle.isEmpty {
            result = threads(for: filter).filter { projectId == nil || $0.projectId == projectId }
        } else if filter == .all && projectId == nil, let asciiNeedle = Self.asciiBytesIfPure(needle) {
            result = searchAllThreadsASCII(asciiNeedle)
        } else {
            result = searchBucket(threads(for: filter), needle: needle, projectId: projectId)
        }

        if includeArchived && !archivedThreads.isEmpty {
            let archived = archivedThreads.filter { thread in
                if let projectId, thread.projectId != projectId { return false }
                switch filter {
                case .all: return true
                case .active: return thread.status.isRunning || liveById[thread.id]?.isActive == true
                case .needsInput: return thread.status.isNeedsInput
                case .pinned: return thread.pinnedAt != nil
                }
            }
            result += needle.isEmpty ? archived : searchBucket(archived, needle: needle, projectId: nil)
        }

        if queryCache.count >= 32 {
            queryCache.removeAll(keepingCapacity: true)
        }
        queryCache[key] = result
        return result
    }

    private func ensureActiveThreadsFresh() {
        guard activeThreadsDirty else { return }
        activeThreadsDirty = false
        var rebuilt: [ThreadItem] = []
        rebuilt.reserveCapacity(activeThreads.count + 4)
        for thread in allThreads {
            if thread.status.isRunning || liveById[thread.id]?.isActive == true {
                rebuilt.append(thread)
            }
        }
        activeThreads = rebuilt
    }

    private func ensureSearchIndexBuilt() {
        guard !searchBuilt else { return }
        searchBuilt = true

        searchBlob.reserveCapacity(allThreads.count * 64)
        threadEndOffsets.reserveCapacity(allThreads.count)

        for thread in allThreads {
            Self.appendLowercasedUTF8(thread.title, into: &searchBlob)
            searchBlob.append(0x20)
            Self.appendLowercasedUTF8(thread.projectName, into: &searchBlob)
            searchBlob.append(0x20)
            Self.appendLowercasedUTF8(thread.branch, into: &searchBlob)
            threadEndOffsets.append(searchBlob.count)
            searchBlob.append(0x00)
        }
    }

    private func searchAllThreadsASCII(_ needleBytes: [UInt8]) -> [ThreadItem] {
        ensureSearchIndexBuilt()
        guard !searchBlob.isEmpty, !needleBytes.isEmpty else { return [] }

        var results: [ThreadItem] = []
        let totalLen = searchBlob.count
        let needleLen = needleBytes.count
        let threadCount = allThreads.count

        searchBlob.withUnsafeBufferPointer { blobBuf in
            needleBytes.withUnsafeBufferPointer { needleBuf in
                guard let blobBase = blobBuf.baseAddress, let needleBase = needleBuf.baseAddress else { return }
                var pos = 0
                var threadLo = 0

                while pos < totalLen {
                    let remaining = totalLen - pos
                    guard remaining >= needleLen,
                          let found = memmem(blobBase.advanced(by: pos), remaining, needleBase, needleLen)
                    else {
                        break
                    }

                    let matchOffset = blobBase.distance(to: found.assumingMemoryBound(to: UInt8.self))
                    let threadIdx = Self.lowerBound(in: threadEndOffsets, from: threadLo, target: matchOffset)
                    guard threadIdx < threadCount else { break }

                    results.append(allThreads[threadIdx])
                    pos = threadEndOffsets[threadIdx] + 1
                    threadLo = threadIdx + 1
                }
            }
        }
        return results
    }

    private func searchBucket(_ bucket: [ThreadItem], needle: String, projectId: String?) -> [ThreadItem] {
        let asciiNeedle = Self.asciiBytesIfPure(needle)
        var results: [ThreadItem] = []

        if let asciiNeedle {
            var scratch: [UInt8] = []
            scratch.reserveCapacity(128)
            for thread in bucket {
                if let projectId, thread.projectId != projectId { continue }
                scratch.removeAll(keepingCapacity: true)
                Self.appendLowercasedUTF8(thread.title, into: &scratch)
                scratch.append(0x20)
                Self.appendLowercasedUTF8(thread.projectName, into: &scratch)
                scratch.append(0x20)
                Self.appendLowercasedUTF8(thread.branch, into: &scratch)
                if Self.containsBytes(scratch, needle: asciiNeedle) {
                    results.append(thread)
                }
            }
            return results
        }

        for thread in bucket {
            if let projectId, thread.projectId != projectId { continue }
            let haystack = "\(thread.title) \(thread.projectName) \(thread.branch)".lowercased()
            if haystack.contains(needle) {
                results.append(thread)
            }
        }
        return results
    }

    private static func lowerBound(in offsets: [Int], from start: Int, target: Int) -> Int {
        var lo = start
        var hi = offsets.count
        while lo < hi {
            let mid = lo + ((hi - lo) >> 1)
            if offsets[mid] <= target {
                lo = mid + 1
            } else {
                hi = mid
            }
        }
        return lo
    }

    private static func containsBytes(_ haystack: [UInt8], needle: [UInt8]) -> Bool {
        guard haystack.count >= needle.count, !needle.isEmpty else { return false }
        return haystack.withUnsafeBufferPointer { hBuf in
            needle.withUnsafeBufferPointer { nBuf in
                guard let hBase = hBuf.baseAddress, let nBase = nBuf.baseAddress else { return false }
                return memmem(hBase, hBuf.count, nBase, nBuf.count) != nil
            }
        }
    }

    private static func appendLowercasedUTF8(_ string: String, into buffer: inout [UInt8]) {
        let mark = buffer.count
        let completedASCII: Bool? = string.utf8.withContiguousStorageIfAvailable { buf in
            for i in 0..<buf.count {
                let byte = buf[i]
                if byte >= 0x80 {
                    return false
                }
                buffer.append((byte >= 65 && byte <= 90) ? (byte &+ 32) : byte)
            }
            return true
        }
        if completedASCII == true { return }
        if completedASCII == false {
            buffer.removeSubrange(mark..<buffer.count)
            buffer.append(contentsOf: string.lowercased().utf8)
            return
        }
        for byte in string.utf8 {
            if byte >= 0x80 {
                buffer.removeSubrange(mark..<buffer.count)
                buffer.append(contentsOf: string.lowercased().utf8)
                return
            }
            buffer.append((byte >= 65 && byte <= 90) ? (byte &+ 32) : byte)
        }
    }

    private static func asciiBytesIfPure(_ string: String) -> [UInt8]? {
        var bytes: [UInt8] = []
        bytes.reserveCapacity(string.utf8.count)
        for byte in string.utf8 {
            if byte == 0 || byte >= 0x80 {
                return nil
            }
            bytes.append(byte)
        }
        return bytes
    }

    private static func trimmedLowercased(_ raw: String) -> String {
        guard !raw.isEmpty else { return "" }
        let utf8 = raw.utf8
        var allASCII = true
        for b in utf8 where b >= 0x80 {
            allASCII = false
            break
        }
        guard allASCII else {
            return raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        }

        var start = utf8.startIndex
        let end = utf8.endIndex
        while start < end && isASCIIWhitespace(utf8[start]) {
            start = utf8.index(after: start)
        }
        guard start < end else { return "" }

        var trimEnd = end
        while trimEnd > start {
            let prev = utf8.index(before: trimEnd)
            if isASCIIWhitespace(utf8[prev]) {
                trimEnd = prev
            } else {
                break
            }
        }

        var needsLower = false
        var i = start
        while i < trimEnd {
            let b = utf8[i]
            if b >= 65 && b <= 90 {
                needsLower = true
                break
            }
            i = utf8.index(after: i)
        }
        if !needsLower && start == utf8.startIndex && trimEnd == end {
            return raw
        }

        var out: [UInt8] = []
        out.reserveCapacity(utf8.distance(from: start, to: trimEnd))
        var j = start
        while j < trimEnd {
            let b = utf8[j]
            out.append((b >= 65 && b <= 90) ? (b &+ 32) : b)
            j = utf8.index(after: j)
        }
        return String(decoding: out, as: UTF8.self)
    }

    private static func isASCIIWhitespace(_ byte: UInt8) -> Bool {
        byte == 0x20 || byte == 0x09 || byte == 0x0A || byte == 0x0D
    }

    private static func isGreaterASCIIOrder(_ lhs: String, _ rhs: String) -> Bool {
        let fast = lhs.utf8.withContiguousStorageIfAvailable { lBuf -> Bool? in
            rhs.utf8.withContiguousStorageIfAvailable { rBuf -> Bool in
                let minLen = min(lBuf.count, rBuf.count)
                if minLen > 0, let lBase = lBuf.baseAddress, let rBase = rBuf.baseAddress {
                    let cmp = memcmp(lBase, rBase, minLen)
                    if cmp != 0 { return cmp > 0 }
                }
                return lBuf.count > rBuf.count
            }
        }
        if let fast, let result = fast {
            return result
        }
        let a = lhs.utf8
        let b = rhs.utf8
        var ia = a.startIndex
        var ib = b.startIndex
        let ea = a.endIndex
        let eb = b.endIndex
        while ia < ea && ib < eb {
            let ba = a[ia]
            let bb = b[ib]
            if ba != bb { return ba > bb }
            ia = a.index(after: ia)
            ib = b.index(after: ib)
        }
        return ia < ea
    }
}
