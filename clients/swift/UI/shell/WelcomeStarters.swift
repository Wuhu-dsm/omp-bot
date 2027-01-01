import AppKit

/// Suggestions insert at the current selection, independently of the file picker.
final class WelcomeStarters: Plane {
    private let buttons: [Action]

    init(editor: Composer) {
        buttons = Composer.starters.map { starter in
            let button = Action(editor.theme, starter.title, text: starter.short)
            button.image = starter.icon.image(editor.theme, size: 16)
            button.radius = 18
            button.perform = { [weak editor] in
                guard let editor, editor.addFile.canDispatch, editor.input.isEditable,
                      !editor.input.hasMarkedText(), editor.window?.makeFirstResponder(editor.input) == true else { return }
                editor.input.insertText(starter.title, replacementRange: editor.input.selectedRange())
            }
            return button
        }
        super.init(frame: .zero)
        passesClicks = true
        buttons.forEach { addSubview($0) }
    }

    required init?(coder: NSCoder) { nil }

    func refresh() {
        for button in buttons {
            button.font = button.theme.font(.label)
            button.needsDisplay = true
        }
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let gap: CGFloat = bounds.width < 400 ? 5 : 9
        let available = (bounds.width + gap) / CGFloat(buttons.count) - gap
        let widths = buttons.map { button in
            let title = (button.title as NSString).size(withAttributes: [.font: button.theme.font(.label)])
            return min(available, ceil(title.width) + 47)
        }
        var x = (bounds.width - widths.reduce(0, +) - gap * CGFloat(buttons.count - 1)) / 2
        for (button, width) in zip(buttons, widths) {
            button.place(x, 0, width, 36)
            x += width + gap
        }
    }
}
