import AppKit
import OmpClient

@MainActor
final class AsideTransfer {
    typealias Selection = (text: String, request: String)
    private let theme: DesktopAppearance
    let transfer, confirm, dismiss: Action
    let preview = NSScrollView()
    let original = NSTextView()
    private var offer: Selection?
    private(set) var selection: Selection?
    var notify: ((String) -> Void)?

    init(_ theme: DesktopAppearance) {
        self.theme = theme
        transfer = Action(theme, "预览后注入主会话", icon: "arrow.left.to.line", text: "转交主线", style: .subtle)
        confirm = Action(theme, "确认并发送至主会话", text: "确认发送", style: .primary)
        dismiss = Action(theme, "取消转交", text: "取消")
        original.isEditable = false
        original.drawsBackground = false
        original.textContainerInset = .init(width: 8, height: 8)
        original.isVerticallyResizable = true
        original.isHorizontallyResizable = false
        original.autoresizingMask = [.width]
        original.textContainer?.widthTracksTextView = true
        preview.documentView = original
        preview.hasVerticalScroller = true
        preview.scrollerStyle = .overlay
        preview.drawsBackground = false
        transfer.perform = { [weak self] in
            guard let self, let offer, selection == nil else { return }
            selection = offer
            original.string = offer.text
            original.font = theme.font(.body)
            original.textColor = theme.palette.ink
            original.scrollToBeginningOfDocument(nil)
            notify?("确认后仅将下文发送至当前主会话")
        }
        dismiss.perform = { [weak self] in self?.cancel() }
    }

    func update(_ snapshot: Snapshot, request: String?, writable: Bool, sent: Bool) {
        offer = nil
        if writable, !sent, let request, let last = snapshot.items.last, last.role == "assistant",
           last.truncated != true, let source = snapshot.side, source.answer == last.id {
            switch source.mode {
            case "answer": offer = ("来自侧问\n" + last.text, request)
            case "suggestion":
                if let text = source.text, !text.isEmpty { offer = (text, request) }
            default: break
            }
        }
        if selection?.request != offer?.request || selection?.text != offer?.text { selection = nil }
        transfer.isEnabled = offer != nil
        transfer.title = sent ? "已转交" : "转交主线"
        transfer.identify(offer == nil && !sent ? "没有完整可转交的建议" : "预览后转交当前主会话")
    }

    func cancel() {
        guard selection != nil else { return }
        selection = nil
        notify?("")
    }
}
