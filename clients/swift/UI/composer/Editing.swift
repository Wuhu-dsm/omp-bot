import AppKit
import OmpClient

final class InputText: NSTextView {
    var receivePaste: ((NSPasteboard, Bool) -> Bool)?
    var allowsFocus: () -> Bool = { true }
    var chipRanges: () -> [NSRange] = { [] }
    let badges = InlineBadges()

    // Replacing the string alone carries the previous first glyph's fallback
    // font and badge spacing into the next conversation or history entry.
    func replaceDraft(_ value: String) {
        let defaults = typingAttributes
        string = value
        if let storage = textStorage, storage.length > 0 {
            storage.setAttributes(defaults, range: NSRange(location: 0, length: storage.length))
        }
    }

    override func paste(_ sender: Any?) {
        if receivePaste == nil { super.paste(sender) }
        else { _ = receivePaste?(.general, false) }
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if receivePaste != nil && sender.draggingPasteboard.availableType(from: [.fileURL, .png, .tiff]) != nil {
            return isEditable ? .copy : []
        }
        return super.draggingEntered(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if let receivePaste, isEditable, !hasMarkedText(), let layout = layoutManager, let container = textContainer {
            let point = convert(sender.draggingLocation, from: nil)
            let origin = textContainerOrigin
            let drop = layout.characterIndex(for: NSPoint(x: point.x - origin.x, y: point.y - origin.y),
                                             in: container, fractionOfDistanceBetweenInsertionPoints: nil)
            let range = PromptChips.expanded(NSRange(location: min(drop, string.utf16.count), length: 0), over: chipRanges())
            setSelectedRange(NSRange(location: NSMaxRange(range), length: 0))
            return receivePaste(sender.draggingPasteboard, false)
        }
        return super.performDragOperation(sender)
    }

    var onSubmit: (() -> Void)?
    var controls = DesktopControls()
    let recall = Recall()
    var onRecall: (() -> Void)?
    var onFocus: ((Bool) -> Void)?
    private var displaced = ""
    private var displacedSelection: NSRange?
    var animateCaret = false { didSet { if !animateCaret { stopCaret() } } }

    private var caret: NSView? {
        if #available(macOS 14.0, *) { return subviews.first { $0 is NSTextInsertionIndicator } }
        return nil
    }

    private func stopCaret() {
        caret?.layer?.removeAnimation(forKey: "catboy.caret")
    }

    // Only move AppKit's indicator. Text, selection, blink and IME geometry stay native.
    private func edit(_ change: () -> Void) {
        guard animateCaret, window?.isKeyWindow == true, window?.firstResponder === self, !hasMarkedText(),
              selectedRanges.count == 1, selectedRange().length == 0,
              let point = caret, let layer = point.layer else { change(); return }
        let before = point.frame.origin
        var x = before.x
        if let move = layer.animation(forKey: "catboy.caret") as? CABasicAnimation {
            if let live = layer.presentation() { x = live.frame.minX }
            else { x += (move.fromValue as? NSNumber)?.doubleValue ?? 0 }
            stopCaret()
        }
        change()
        guard point === caret, before.y == point.frame.minY, before.x != point.frame.minX, !hasMarkedText(),
              abs(before.x - point.frame.minX) < 28, abs(x - point.frame.minX) > 0.25 else { return }
        let motion = CABasicAnimation(keyPath: "transform.translation.x")
        motion.fromValue = x - point.frame.minX
        motion.toValue = 0
        motion.duration = 0.08
        motion.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer.add(motion, forKey: "catboy.caret")
    }

    override func insertText(_ string: Any, replacementRange: NSRange) {
        let text = (string as? String) ?? (string as? NSAttributedString)?.string
        if let text, !hasMarkedText(), recall.jump(self, to: text) { return }
        let selection = replacementRange.location == NSNotFound ? selectedRange() : replacementRange
        let expanded = hasMarkedText() ? selection : PromptChips.expanded(selection, over: chipRanges())
        let replacementRange = expanded == selection ? replacementRange : expanded
        guard replacementRange.length == 0, text?.prefix(2).count == 1 else {
            stopCaret()
            super.insertText(string, replacementRange: replacementRange)
            return
        }
        edit { super.insertText(string, replacementRange: replacementRange) }
    }

    override func deleteBackward(_ sender: Any?) {
        if deleteChip(backward: true) { return }
        edit { super.deleteBackward(sender) }
    }

    override func deleteForward(_ sender: Any?) {
        if !deleteChip(backward: false) { super.deleteForward(sender) }
    }

    private func deleteChip(backward: Bool) -> Bool {
        guard isEditable, !hasMarkedText() else { return false }
        let selection = selectedRange()
        let cursor = selection.location - (backward ? 1 : 0)
        let span = selection.length > 0 ? selection : NSRange(location: max(0, cursor), length: cursor < 0 ? 0 : 1)
        let range = PromptChips.expanded(span, over: chipRanges())
        guard range != span || chipRanges().contains(range) else { return false }
        insertText("", replacementRange: range)
        return true
    }
    override func setSelectedRanges(_ ranges: [NSValue], affinity: NSSelectionAffinity, stillSelecting flag: Bool) {
        stopCaret()
        guard ranges.count == 1, !hasMarkedText(), let next = ranges.first?.rangeValue, next.location != NSNotFound else {
            super.setSelectedRanges(ranges, affinity: affinity, stillSelecting: flag)
            return
        }
        var span = PromptChips.expanded(next, over: chipRanges())
        if next.length == 0 && span.length > 0 {
            let edge = next.location < selectedRange().location ? span.location : NSMaxRange(span)
            span = NSRange(location: edge, length: 0)
        }
        super.setSelectedRanges([NSValue(range: span)], affinity: affinity, stillSelecting: flag)
    }

    override var acceptsFirstResponder: Bool { allowsFocus() && super.acceptsFirstResponder }

    override func becomeFirstResponder() -> Bool {
        guard allowsFocus() else { return false }
        let ok = super.becomeFirstResponder()
        if ok { onFocus?(true) }
        return ok
    }

    override func resignFirstResponder() -> Bool {
        stopCaret()
        let ok = super.resignFirstResponder()
        if ok { onFocus?(false) }
        return ok
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 9, !hasMarkedText(), let receivePaste,
           !event.modifierFlags.intersection([.control, .command]).isEmpty {
            _ = receivePaste(.general, event.modifierFlags.contains(.shift))
            return
        }
        if !hasMarkedText(), [36, 76].contains(event.keyCode) {
            guard !event.isARepeat else { return }
            switch controls.returnAction(event.desktopModifiers, marked: hasMarkedText(), repeating: false) {
            case .send: onSubmit?()
            case .newline: if isEditable { insertNewline(nil) }
            case .pass: super.keyDown(with: event)
            }
            return
        }
        super.keyDown(with: event)
    }

    override func setMarkedText(_ string: Any, selectedRange: NSRange, replacementRange: NSRange) {
        stopCaret()
        if !hasMarkedText() {
            let range = replacementRange.location == NSNotFound ? self.selectedRange() : replacementRange
            displacedSelection = self.selectedRange()
            displaced = Range(range, in: self.string).map { String(self.string[$0]) } ?? ""
        }
        super.setMarkedText(string, selectedRange: selectedRange, replacementRange: replacementRange)
    }

    override func unmarkText() {
        super.unmarkText()
        displaced = ""
        displacedSelection = nil
    }

    func endComposition() {
        if hasMarkedText() {
            let range = markedRange(), original = displaced, previous = displacedSelection
            inputContext?.discardMarkedText()
            if range.location != NSNotFound && NSMaxRange(range) <= (string as NSString).length {
                insertText(original, replacementRange: range)
            }
            unmarkText()
            if let previous, previous.location != NSNotFound, NSMaxRange(previous) <= string.utf16.count {
                setSelectedRange(previous)
            }
        }
    }
}

/// Transient editing state belongs to the current window and draft.
@MainActor
final class Recall {
    var prompts: () -> [PromptComposition] = { [] }
    var older: (() async throws -> [PromptComposition])?
    private var history = [PromptComposition]()
    private var cursor = -1
    private var draft = ""
    private var selectedCommand = false
    func hasSideTag(_ input: InputText) -> Bool {
        cursor < 0 ? PromptChips.command(in: input) != nil : selectedCommand
    }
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
            selectedCommand = PromptChips.command(in: input) != nil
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
            input.replaceDraft(draft)
        } else {
            let source = history[target].draft()
            input.replaceDraft(source.text)
            shelf?.items = source.items
        }
        cursor = target
        PromptChips.setCommand(cursor < 0 && selectedCommand, in: input)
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
    func previousQuestions() async throws -> [PromptComposition] {
        var questions = [PromptComposition]()
        var cursor: String?
        let current = selection, revision = snapshot.version
        repeat {
            try Task.checkCancellation()
            let page = try await history(cursor: cursor, limit: 100)
            guard current == selection, revision == snapshot.version else { throw ClientError.staleSelection }
            for item in page.items.reversed() where item.role == "user" {
                if item.truncated == true {
                    struct Detail: Decodable { let text: String; let chips: [PromptChip]? }
                    let detail = try await resource(item)
                    let full = try JSONDecoder().decode(Detail.self, from: detail.data)
                    questions.append(.init(text: full.text, chips: full.chips ?? []))
                } else { questions.append(.init(text: item.text, chips: item.chips ?? [])) }
            }
            cursor = page.next
        } while cursor != nil
        return questions
    }
}
