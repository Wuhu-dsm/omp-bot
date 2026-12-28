import AppKit
import OmpClient

/// Transient editing state belongs to the current window and draft.
@MainActor
final class Recall {
    var prompts: () -> [String] = { [] }
    var older: (() async throws -> [String])?
    private var history = [String]()
    private var cursor = -1
    private var draft = ""
    weak var shelf: AttachmentShelf?
    private var parked: [DraftAttachment]?
    var draftItems: [DraftAttachment] { parked ?? shelf?.items ?? [] }
    private var position = NSRange()
    private var ring = [String]()
    private var cutEnd: Int?
    private var pasted: NSRange?
    private var slot = 0
    private var jumpBack: Bool?
    private var loading: Task<Void, Never>?

    func reset() {
        edited()
        ring.removeAll()
    }

    func edited() {
        loading?.cancel()
        loading = nil
        history.removeAll()
        draft = ""
        parked = nil
        cursor = -1
        jumpBack = nil
        cutEnd = nil
        pasted = nil
    }

    func jump(_ input: InputText, to text: String) -> Bool {
        guard let back = jumpBack else { return false }
        jumpBack = nil
        guard let character = text.first, text.count == 1,
              let range = Range(input.selectedRange(), in: input.string) else { return false }
        let content = input.string
        let index = back ? content[..<range.lowerBound].lastIndex(of: character)
                         : content[range.lowerBound...].dropFirst().firstIndex(of: character)
        if let index {
            let target = NSRange(index..<index, in: content)
            input.setSelectedRange(target)
            input.scrollRangeToVisible(target)
        }
        return true
    }

    private func cut(_ input: InputText) {
        let old = input.selectedRange()
        if old.length == 0 { input.moveWordLeftAndModifySelection(nil) }
        let selection = input.selectedRange()
        guard selection.length > 0, let range = Range(selection, in: input.string) else { return }
        let removed = String(input.string[range])
        let continuing = cutEnd == NSMaxRange(selection) && old.length == 0 && !ring.isEmpty
        input.replaceSelection("")
        if continuing { ring[0] = removed + ring[0] }
        else {
            ring.insert(removed, at: 0)
            if ring.count > 16 { ring.removeLast() }
        }
        cutEnd = selection.location
    }

    private func paste(_ input: InputText, rotate: Bool) {
        guard !ring.isEmpty else { return }
        if rotate {
            guard let pasted, input.selectedRange() == NSRange(location: NSMaxRange(pasted), length: 0),
                  let range = Range(pasted, in: input.string), input.string[range] == ring[slot] else { return }
            input.setSelectedRange(pasted)
            slot = (slot + 1) % ring.count
        } else { slot = 0 }
        let location = input.selectedRange().location
        input.replaceSelection(ring[slot])
        pasted = NSRange(location: location, length: ring[slot].utf16.count)
    }

    private func atEdge(_ input: InputText, up: Bool) -> Bool {
        let selected = input.selectedRange()
        guard selected.length == 0, let layout = input.layoutManager, let container = input.textContainer else { return false }
        layout.ensureLayout(for: container)
        let end = input.string.utf16.count
        if selected.location == end, layout.extraLineFragmentTextContainer != nil {
            return !up || end == 0
        }
        guard end > 0 else { return true }
        let glyph = layout.glyphIndexForCharacter(at: min(selected.location, end - 1))
        var row = NSRange()
        _ = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: &row)
        return up ? row.location == 0 : NSMaxRange(row) == layout.numberOfGlyphs && layout.extraLineFragmentTextContainer == nil
    }

    private func browse(_ input: InputText, up: Bool) -> Bool {
        guard atEdge(input, up: up), up || cursor >= 0 else { return false }
        if cursor < 0 {
            draft = input.string
            position = input.selectedRange()
            history = prompts()
        }
        let target = cursor + (up ? 1 : -1)
        guard target < history.count else {
            guard let older else { return cursor >= 0 }
            if loading == nil {
                let before = input.selectedRange()
                loading = Task { [weak self, weak input] in
                    let all = try? await older()
                    guard !Task.isCancelled, let self, let input else { return }
                    loading = nil
                    guard let all, target < all.count, input.isEditable, !input.hasMarkedText(),
                          before == input.selectedRange(), input.window?.firstResponder === input else { return }
                    history = all
                    show(target, in: input)
                }
            }
            return true
        }
        loading?.cancel()
        loading = nil
        show(target, in: input)
        return true
    }

    private func show(_ target: Int, in input: InputText) {
        if cursor < 0 { parked = shelf?.items }
        if target < 0 {
            shelf?.items = parked ?? []
            parked = nil
        } else if shelf?.items.isEmpty == false { shelf?.items = [] }
        cursor = target
        input.string = cursor < 0 ? draft : history[cursor]
        input.undoManager?.removeAllActions(withTarget: input)
        input.setSelectedRange(cursor < 0 ? position : NSRange(location: input.string.utf16.count, length: 0))
        input.scrollRangeToVisible(input.selectedRange())
        input.onRecall?()
    }

    func handle(_ event: NSEvent, input: InputText) -> Bool {
        guard input.isEditable, !input.hasMarkedText() else { return false }
        let flags = event.modifierFlags.intersection([.command, .control, .option, .shift])
        if event.keyCode == 53, jumpBack != nil { jumpBack = nil; return true }
        if flags.isEmpty {
            switch event.keyCode {
            case 126, 125: return browse(input, up: event.keyCode == 126)
            case 115: input.moveToBeginningOfLine(nil)
            case 119: input.moveToEndOfLine(nil)
            default: return false
            }
        } else if event.keyCode == 30 && (flags == .control || flags == [.control, .option]) {
            jumpBack = flags.contains(.option)
        } else if event.keyCode == 16 && flags == .option {
            paste(input, rotate: true)
        } else if event.keyCode == 6 && (flags == [.control, .shift] || flags == [.control, .command, .shift]) {
            input.undoManager?.redo()
        } else if flags == .control {
            switch event.charactersIgnoringModifiers?.lowercased() {
            case "w": cut(input)
            case "y": paste(input, rotate: false)
            case "j": input.insertNewline(nil)
            case "f": input.moveForward(nil)
            case "d": input.deleteForward(nil)
            case "z": input.undoManager?.undo()
            default: return false
            }
        } else { return false }
        return true
    }
}

extension InputText {
    func replaceSelection(_ text: String) {
        breakUndoCoalescing()
        insertText(text, replacementRange: selectedRange())
        breakUndoCoalescing()
    }
}

extension DesktopSession {
    func previousQuestions() async throws -> [String] {
        var questions = [String]()
        var cursor: String?
        let current = selection, revision = snapshot.version
        repeat {
            try Task.checkCancellation()
            let page = try await history(cursor: cursor, limit: 100)
            guard current == selection, revision == snapshot.version else { throw ClientError.staleSelection }
            for item in page.items.reversed() where item.role == "user" {
                if item.truncated == true {
                    struct Detail: Decodable { var text: String }
                    let detail = try await resource(item)
                    questions.append(try JSONDecoder().decode(Detail.self, from: detail.data).text)
                } else { questions.append(item.text) }
            }
            cursor = page.next
        } while cursor != nil
        return questions
    }
}
