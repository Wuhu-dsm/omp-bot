import Foundation
import OmpClient

@MainActor
final class Conversation {
    private struct Preview {
        let request: String
        let previous: String?
        let text: String
        var run: String?
        let photos: [Data]
        let names: [String]
        let chips: [PromptChip]

        func storedID(in items: [Message]) -> String? {
            let end = previous.flatMap { id in items.lastIndex { $0.id == id } }
            let fresh = items.dropFirst(end.map { $0 + 1 } ?? 0)
            let keys = chips.compactMap(\.imageKey)
            if !keys.isEmpty {
                return fresh.first { $0.role == "user" && $0.chips?.compactMap(\.imageKey) == keys }?.id
            }
            guard let row = fresh.last(where: { $0.role == "user" }),
                  row.text == text || (row.truncated == true && text.hasPrefix(row.text)) else { return nil }
            return row.id
        }
    }

    let titles = ImageTitles()
    func restoreTitles(_ preferences: DesktopDefaults) { titles.restore(preferences) }

    private var outgoing = [String: Preview]()
    private var selected: String?
    private var tail = Snapshot.empty
    private var expandable: Bool {
        tail.hasEarlier == true || tail.items.contains { $0.truncated == true }
    }
    private var pages = [TranscriptLine]()
    private var cursor: String?
    private var loaded = false
    private var reading = false
    private var pendingPreview: (anchor: String?, restoring: Bool)?
    private var previewTask: Task<Void, Never>?
    private var probedHistoryTail = false
    private var refreshedPreview: (writer: String, tail: String)?
    private(set) var lines = [TranscriptLine]()
    private(set) var canReadMore = false

    func show(_ intent: Drafts.Pending, after previous: String?) {
        titles.record(intent.imageNames, conversation: intent.conversation, chips: intent.chips)
        outgoing[intent.conversation] = Preview(request: intent.request, previous: previous, text: intent.text,
                                                photos: intent.images.map(\.data), names: intent.imageNames, chips: intent.chips)
    }

    func received(_ intent: Drafts.Pending, run: Run?) {
        guard outgoing[intent.conversation]?.request == intent.request else { return }
        if let run { outgoing[intent.conversation]?.run = run.id }
        else { outgoing[intent.conversation] = nil }
    }

    func render(_ session: DesktopSession, in transcript: TranscriptView, sending intent: Drafts.Pending? = nil) {
        let snapshot = session.snapshot
        let name = session.selection ?? intent?.conversation
        let changed = name != selected || snapshot.version != tail.version
        // A reload can interrupt a page or image read and still return the same version.
        if changed || !session.historyReady {
            previewTask?.cancel()
            previewTask = nil
        }
        if changed {
            pendingPreview = nil
            probedHistoryTail = false
            pages = []
            cursor = nil
            loaded = false
            let replacing = name == selected && tail.version != nil
            tail = snapshot
            if replacing, expandable, let anchor = transcript.readingID,
               !snapshot.items.contains(where: { $0.id == anchor && $0.truncated != true }) {
                pendingPreview = (anchor, true)
            } else if let recent = snapshot.items.suffix(8).first(where: { $0.truncated == true }) {
                // Paint the bounded preview immediately, then resolve recent media and large replies.
                pendingPreview = (recent.id, false)
            }
        }
        // A snapshot contains dialogue only. On cold open, one history page
        // recovers short tool-only turns and standalone executions as well.
        let runningHere = session.active?.conversation == name && session.active?.state.inFlight == true
        if pendingPreview == nil, !loaded, !probedHistoryTail, !runningHere, name != nil,
           snapshot.version != nil, session.historyReady {
            probedHistoryTail = true
            pendingPreview = (nil, false)
        }
        if let pendingPreview, previewTask == nil, session.historyReady {
            previewTask = Task { [weak self, weak session, weak transcript] in
                guard let self, let session, let transcript, !Task.isCancelled else { return }
                await loadPreview(session, through: pendingPreview.anchor)
                guard !Task.isCancelled else { return }
                self.pendingPreview = nil
                previewTask = nil
                render(session, in: transcript)
            }
        }
        guard pendingPreview?.restoring != true else { return }
        // The bounded preview omits tool identities. Keep the current stream until
        // its history page can replace it and the associated progress row together.
        if pendingPreview != nil, selected == name, !session.tools.isEmpty,
           !session.streaming.isEmpty || session.streamingSummary != nil { return }
        selected = name
        let last = lines.last
        let seen = Set(pages.map(\.id))
        lines = tail.items.prefix { !seen.contains($0.id) }.map {
            TranscriptLine(id: $0.id, role: $0.role, text: $0.text, thinking: $0.thinking, chips: $0.chips ?? [])
        }
        lines.append(contentsOf: pages)
        let state = session.active?.state
        let finishing = session.loading && state == .completed
        var pending = false
        if let name, let preview = outgoing[name] {
            if let id = preview.storedID(in: tail.items) {
                transcript.confirm(preview.request, as: id)
                outgoing[name] = nil
            } else if preview.run != nil && !session.loading && state?.isTerminal == true {
                outgoing[name] = nil
            } else {
                pending = preview.run == nil || finishing
                lines.append(TranscriptLine(id: preview.request, role: "user", text: preview.text, thinking: nil,
                                            images: preview.photos, imageNames: preview.names, chips: preview.chips))
            }
        }
        if let name {
            for i in lines.indices where !lines[i].images.isEmpty && lines[i].imageNames.isEmpty {
                lines[i].imageNames = titles.names(conversation: name, chips: lines[i].chips)
            }
        }
        let historyCalls = Set(lines.compactMap { $0.operation?.call })
        let visibleTools = session.tools.filter { !historyCalls.contains($0.toolCallId) }.map { event in
            let id = "tool-" + event.id + "-" + event.toolCallId
            return TranscriptLine(id: id, role: "toolResult", text: "",
                                  thinking: nil, operation: ToolRow(event))
        }
        lines.append(contentsOf: visibleTools)
        var streamingID: String?
        var live = session.streaming, summary = session.streamingSummary
        if session.loading, state == .completed || state == .cancelled,
           live.isEmpty, let last, last.role == "assistant", last.id == session.active?.id {
            live = last.text
            summary = last.thinking
        }
        let hasText = live.contains { !$0.isWhitespace } || summary != nil
        let toolsInFlight = visibleTools.contains { $0.operation?.active == true }
        let awaiting = session.connected && session.approval == nil && !hasText && !toolsInFlight &&
            (pending || state == .queued || state == .preparing || state == .running)
        if let run = session.active, hasText,
           run.state.inFlight || run.state == .cancelled || finishing,
           lines.last?.role != "assistant" || lines.last?.text != live || lines.last?.thinking != summary {
            lines.append(TranscriptLine(id: run.id, role: "assistant", text: live, thinking: summary))
            if run.state.inFlight { streamingID = run.id }
        }
        canReadMore = loaded ? cursor != nil : expandable
        transcript.hasEarlier = canReadMore
        transcript.render(lines, conversation: name, streamingID: streamingID,
                          submitted: intent?.request, awaiting: awaiting)
    }

    func earlier(_ session: DesktopSession, all: Bool = false) async throws {
        guard !reading, canReadMore, session.historyReady else { return }
        reading = true
        defer { reading = false }
        let name = selected, version = tail.version
        while let task = previewTask {
            await task.value
            guard task != previewTask, name == selected, version == tail.version,
                  session.historyReady, canReadMore else { return }
        }
        try await load(session, all: all)
    }

    private func loadPreview(_ session: DesktopSession, through anchor: String?) async {
        do {
            try await load(session, through: anchor, recentOnly: anchor == nil)
        } catch {
            guard !Task.isCancelled else { return }
            guard case ClientError.service("stale_version") = error, let run = session.active,
                  run.state.inFlight, let last = tail.items.last?.id,
                  refreshedPreview?.writer != run.id || refreshedPreview?.tail != last
            else { session.onError?(error); return }
            // Joined turns share one writer. Permit one refresh per distinct message tail.
            refreshedPreview = (run.id, last)
            do { try await session.refreshAppendedHistory() }
            catch { if !Task.isCancelled { session.onError?(error) } }
        }
    }

    private func load(_ session: DesktopSession, through anchor: String? = nil, all: Bool = false,
                      recentOnly: Bool = false) async throws {
        guard let id = selected else { return }
        let version = tail.version
        var remaining = lines.count + tail.items.count
        let old = Set(lines.map(\.id))
        repeat {
            try Task.checkCancellation()
            let result = try await session.history(cursor: cursor, limit: anchor == nil && !all && !recentOnly ? nil : 100)
            try Task.checkCancellation()
            var extra = [TranscriptLine]()
            let representedCalls = Set(result.items.compactMap { $0.tool?.call } +
                                       pages.compactMap { $0.operation?.call } + session.tools.map(\.toolCallId))
            var expanded = false
            for row in result.items {
                var body = row.text, summary = row.thinking, parts = row.parts, chips = row.chips
                if row.truncated == true {
                    struct Content: Decodable {
                        let text: String
                        let thinking: String?
                        let parts: [Entry.Part]?
                        let chips: [PromptChip]?
                    }
                    let resource = try await session.resource(row)
                    let content = try JSONDecoder().decode(Content.self, from: resource.data)
                    body = content.text
                    summary = content.thinking
                    parts = content.parts
                    chips = content.chips
                }
                var images = [Data]()
                var indices = [Int]()
                for part in parts ?? [] {
                    if part.type == "toolCall", let tool = part.name, !representedCalls.contains(part.id ?? "") {
                        body += (body.isEmpty ? "" : "\n") + "调用工具 · " + tool
                    }
                    guard part.type == "attachment", part.media == "image", let index = part.index else { continue }
                    do {
                        let image = try await session.resource(row, attachment: index)
                        guard image.data.count <= 20 * 1024 * 1024 else { throw ClientError.invalidFrame }
                        images.append(image.data)
                        indices.append(index)
                    } catch {
                        try Task.checkCancellation()
                        if case ClientError.staleSelection = error { throw error }
                        if case ClientError.service("stale_version") = error { throw error }
                        body += (body.isEmpty ? "" : "\n") + "第 \(index + 1) 张图片不可用"
                    }
                }
                let operation = ToolRow(history: row)
                guard !body.isEmpty || summary != nil || !images.isEmpty || operation != nil else { continue }
                let prefix = ["user", "assistant"].contains(row.role) || operation != nil ? "" : "历史记录 · "
                var line = TranscriptLine(id: row.id, role: row.role, text: prefix + body, thinking: summary)
                line.operation = operation
                // The journal classifies a mixed assistant entry by its tool call.
                // Its prose is still an assistant message, separate from tool output.
                line.category = row.role == "assistant" && !body.isEmpty ? .markdownText : row.category ?? .markdownText
                line.images = images
                line.imageIndices = indices
                line.chips = chips ?? []
                extra.append(line)
                if !old.contains(row.id) || tail.items.contains(where: { $0.id == row.id && $0.truncated == true }) {
                    expanded = true
                }
            }
            try Task.checkCancellation()
            guard id == selected, version == tail.version else { throw ClientError.staleSelection }
            pages.insert(contentsOf: extra, at: 0)
            loaded = true
            cursor = result.next
            if let anchor {
                remaining -= result.items.count
                if remaining <= 0 || extra.contains(where: { $0.id == anchor }) { break }
            } else if recentOnly || expanded && !all { break }
        } while cursor != nil
    }
}

extension ChatWindow {
    static let lastSessionKey = "desktop.lastSession"

    func remember() {
        if let id = session.selection {
            if defaults.string(forKey: Self.lastSessionKey) != id { defaults.set(id, forKey: Self.lastSessionKey) }
        } else { defaults.removeObject(forKey: Self.lastSessionKey) }
    }

    func title(_ text: String, chips: [PromptChip]?) -> String {
        let visible = PromptComposition(text: text, chips: chips ?? []).visibleTitle
        return String(visible.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(64))
    }
}
