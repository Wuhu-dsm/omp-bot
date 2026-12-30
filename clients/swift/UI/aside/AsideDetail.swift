import AppKit
import OmpClient

final class AsideDetail: Plane {
    let id, parent: String
    let session = DesktopSession()
    let conversation = Conversation()
    private let look: DesktopAppearance
    private let workspace: URL
    lazy var editor = Composer(look, workspace: workspace, branch: "")
    lazy var transcript = TranscriptView(look)
    lazy var overview = Action(look, "侧问概览", icon: "list.bullet")
    lazy var save = Action(look, "保存本地便笺", icon: "checkmark", text: "保存")
    lazy var branch = Action(look, "转为分支会话", icon: "arrow.triangle.branch")
    lazy var transfer = Action(look, "预览后注入主会话", icon: "arrow.left.to.line", text: "转交主线", style: .subtle)
    lazy var confirm = Action(look, "确认并发送至主会话", text: "确认发送", style: .primary)
    lazy var dismiss = Action(look, "取消转交", text: "取消")
    lazy var retry = Action(look, "重试侧问", icon: "arrow.clockwise")
    lazy var pasteboard: NSPasteboard = .general
    lazy var copyReply = Action(look, "复制回答", icon: "doc.on.doc")
    private lazy var retryGlass = GlassHost(look, radius: 14)
    private lazy var actionsGlass = GlassHost(look, radius: 15)
    private lazy var noteGlass = GlassHost(look, radius: 15)
    private lazy var previewGlass = GlassHost(look, radius: GlassMetrics.controlRadius)
    private lazy var heading = caption()
    private lazy var status = caption()
    private lazy var preview = NSScrollView()
    private lazy var original = NSTextView()
    lazy var note = NSTextField()
    var title = ""
    var savedNote = ""
    var promoted = false
    var opening = false
    var sending = false
    var pending: String?
    var submitted = ""
    var submittedItems: [DraftAttachment] = []
    var submittedChips: [PromptChip] = []
    var injected: String? { didSet { if prepared { render() } } }
    var request: String? { session.active.map { "carry-" + $0.id } }
    var writable = false { didSet { if oldValue != writable && prepared { render() } } }
    private(set) var confirmation: (text: String, request: String)?
    private var prepared = false
    private var answer: String? {
        guard session.active?.state == .completed, !session.loading,
              let last = session.snapshot.items.last, last.role == "assistant", last.truncated != true else { return nil }
        return last.text
    }

    init(_ theme: DesktopAppearance, workspace: URL, id: String, parent: String) {
        self.id = id
        self.parent = parent
        self.workspace = workspace
        look = theme
        super.init(frame: .zero)
    }
    required init?(coder: NSCoder) { nil }

    func restore(_ record: AsideRecord) {
        if prepared && note.stringValue == savedNote { note.stringValue = record.note }
        title = record.title
        savedNote = record.note
        promoted = record.branch
    }

    func prepare() {
        guard !prepared else { apply(); return }
        prepared = true
        install(retryGlass, actionsGlass, noteGlass, previewGlass, overview, heading, retry, copyReply, transfer, branch,
                transcript, note, save, editor, status,
                preview, confirm, dismiss)
        note.setAccessibilityLabel("本地便笺")
        note.stringValue = savedNote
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
        editor.onHeight = { [weak self] in self?.needsLayout = true }
        editor.input.setAccessibilityLabel("侧问输入")
        editor.bindAliases(session) { [weak self] in self?.inform($0) }
        transcript.onImage = { [weak self] items, number in
            guard let self else { return }
            editor.showImages(items, index: number, names: transcript.selectedImageNames,
                              numbers: transcript.selectedImageNumbers)
        }
        copyReply.perform = { [weak self] in
            guard let self, let answer else { return }
            pasteboard.clearContents()
            inform(pasteboard.setString(answer, forType: .string) ? "回答已复制" : "复制失败，请重试。")
        }
        transfer.perform = { [weak self] in
            guard let self, writable, injected == nil, let answer, let request else { return }
            let text = "来自侧问\n" + answer
            guard text.utf16.count <= 32768 else { inform("回答太长，请复制后摘录需要的部分。"); return }
            confirmation = (text, request)
            original.string = text
            original.font = look.font(.body)
            original.textColor = look.palette.ink
            original.scrollToBeginningOfDocument(nil)
            inform("确认后会将下文发给主会话模型")
            render()
        }
        dismiss.perform = { [weak self] in self?.cancelTransfer() }
        apply()
        render()
    }

    func apply() {
        guard prepared else { return }
        for host in [retryGlass, actionsGlass, noteGlass, previewGlass] { host.apply(look) }
        editor.apply()
        transcript.apply()
        status.textColor = look.palette.secondary
        status.font = look.font(.caption)
        heading.font = look.font(.bodyStrong)
        heading.textColor = look.palette.ink
        styleInsetField(note, in: look, placeholder: "本地便笺 · 不会发给模型")
        for control in subviews where control is Action { control.needsDisplay = true }
        original.textColor = look.palette.ink
    }

    func cancelTransfer() {
        guard confirmation != nil else { return }
        confirmation = nil
        inform("")
        render()
    }

    func inform(_ message: String) {
        status.stringValue = message
        status.toolTip = message
    }

    func render() {
        guard prepared else { return }
        let editing = writable && !promoted
        let allowed = editing && session.access == .edit
        if !allowed || request != confirmation?.request && confirmation != nil { confirmation = nil }
        let checking = confirmation != nil
        let running = session.active?.state.inFlight == true
        let active = session.connected && running && allowed
        let ok = answer != nil
        heading.stringValue = title.isEmpty ? "新的侧问" : title
        branch.identify(promoted ? "打开分支会话" : "转为分支会话")
        note.isEditable = editing
        save.isEnabled = editing
        transfer.isEnabled = ok && allowed && injected == nil
        transfer.title = injected == nil ? "转交主线" : "已转交"
        copyReply.isEnabled = ok
        branch.isEnabled = writable && (promoted || ok && allowed)
        retry.isEnabled = allowed && session.canSend && (!submitted.isEmpty || !submittedItems.isEmpty)
        retry.isHidden = ![.cancelled, .failed].contains(session.active?.state)
        for item: NSView in [dismiss, confirm, preview, previewGlass] { item.isHidden = !checking }
        for item: NSView in [transcript, editor, noteGlass, note, save, actionsGlass, transfer, copyReply, branch] {
            item.isHidden = checking
        }
        if checking { retry.isHidden = true }
        retryGlass.isHidden = retry.isHidden
        editor.update(welcome: false, editable: editing && (!session.connected || allowed),
                      ready: allowed && session.canSend && !sending, active: active, stopping: false,
                      chatOnly: session.service?.chatOnly == true, model: session.service?.model,
                      placeholder: promoted ? "已转为分支，请打开分支继续…" : "在侧问中追问…")
        if session.connected, session.selection == id { conversation.render(session, in: transcript) }
        needsLayout = true
    }

    override func layout() {
        super.layout()
        guard prepared else { return }
        let w = bounds.width, h = bounds.height
        overview.place(10, 9, 30, 30)
        heading.place(46, 13, w - 126, 24)
        retry.place(12, 47, 30, 28)
        retryGlass.frame = retry.frame
        actionsGlass.place(w - 196, 46, 186, 30)
        copyReply.place(w - 192, 47, 30, 28)
        branch.place(w - 158, 47, 30, 28)
        transfer.place(w - 121, 47, 108, 28)
        editor.limit = max(108, min(h * 0.45, 245))
        let top = h - min(editor.preferredHeight, editor.limit) - 12
        editor.place(11, top, w - 22, h - top - 12)
        noteGlass.place(11, top - 39, w - 22, 30)
        note.place(21, top - 36, w - 105, 25)
        save.place(w - 79, top - 38, 68, 28)
        status.place(16, confirmation == nil ? top - 63 : 47, w - 32, 21)
        transcript.place(4, 82, w - 8, top - 147)
        preview.place(12, 77, w - 24, h - 138)
        previewGlass.frame = preview.frame
        dismiss.place(w - 190, h - 46, 70, 30)
        confirm.place(w - 111, h - 46, 95, 30)
    }
}
