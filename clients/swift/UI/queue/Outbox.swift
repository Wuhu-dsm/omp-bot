import SwiftUI
import OmpClient

struct QueueIntent {
    enum Kind { case add, edit, advance, remove, retry }
    let kind: Kind
    let conversation: String
    let request = UUID().uuidString
    let id: String?
    var text = ""
    var images: [SelectedImage] = []
    var mode = Delivery.followUp
    var model, effort, taskModel: String?
    var chips: [PromptChip] = []
    var keepImages: [Int]?
}

final class Outbox: Plane {
    unowned let body: Workspace
    private let surface: Panel
    private lazy var host = NSHostingView(rootView: card())
    private var collapsed = false
    private let folding = WorkspaceMotion()
    private var revealed: CGFloat = 1 { didSet { body.needsLayout = true } }
    private var retry: String?
    private var retried = Set<String>()
    private var editing: QueueItem?
    private var selection: String?
    private var identity: String?
    private var selectionVersion: UInt64 = 0
    private(set) var draft: Composer?
    private(set) var items = [QueueItem]()
    private(set) var busy = false
    var commit: ((QueueIntent) async throws -> [QueueItem])?
    var reload: (() -> Void)?
    weak var imageTitles: ImageTitles?
    private var motion: Bool { body.look.animatesControls }

    init(_ owner: Workspace) {
        body = owner
        surface = Panel(owner.look, .notice)
        super.init(frame: .zero)
        isHidden = true
        owner.editor.onFollowUp = { [weak self] in self?.change(.add) }
        owner.editor.onSteer = { [weak self] in self?.change(.add, mode: .steer) }
        install(surface)
        host.matchContainer()
        surface.install(host)
    }

    required init?(coder: NSCoder) { nil }

    private func card() -> QueueCard {
        QueueCard(rows: items, collapsed: collapsed, busy: busy, editing: editing, palette: body.look.palette, theme: body.look,
                  isDark: body.look.isDark, motion: motion, retry: retry != nil) { [weak self] op, id in
            guard let self else { return }
            switch op {
            case .toggle: toggle()
            case .edit: if let id { edit(id) }
            case .cancel: endEdit()
            case .remove: change(.remove, id: id)
            case .advance: change(.advance, id: id)
            case .retry: change(.retry, id: retry)
            }
        }
    }

    func redraw() {
        let wasHidden = isHidden
        isHidden = items.isEmpty && retry == nil
        if !isHidden {
            surface.apply()
            host.rootView = card()
            draft?.apply()
            if wasHidden && motion {
                let fade = CABasicAnimation(keyPath: "opacity")
                fade.duration = GlassMotion.hoverDuration
                fade.fromValue = 0
                fade.toValue = 1
                layer?.add(fade, forKey: "entry")
            }
        }
        body.needsLayout = true
        needsLayout = true
    }

    func update(_ state: WorkspaceState) {
        let allowed = state.connected && state.rights == .edit && state.approval == nil &&
            state.review == nil && state.editable && state.service?.stopping == false
        let next = allowed ? state.selected : nil
        let changed = selection != next
        if changed {
            selectionVersion &+= 1
            selection = next
            items = []
            collapsed = false
            folding.stop()
            revealed = 1
            endEdit(focus: false)
        }
        let failed = next != nil && state.active?.state == .failed ? state.active?.id : nil
        let offer = failed.flatMap { retried.contains($0) ? nil : $0 }
        if changed || retry != offer {
            retry = offer
            redraw()
            if next != nil { reload?() }
        }
    }

    func show(_ list: [QueueItem]) {
        guard selection != nil, items != list else { return }
        items = list
        if let editing, !list.contains(where: { $0.id == editing.id }) { endEdit() }
        redraw()
    }

    func toggle() {
        collapsed.toggle()
        folding.move(body, seconds: motion && body.state.focused ? GlassMotion.panelDuration : 0,
                     to: [(\.outbox.revealed, collapsed ? 0 : 1)])
        redraw()
    }

    func edit(_ id: String) {
        guard !collapsed, let item = items.first(where: { $0.id == id }), !busy, draft == nil else { return }
        body.completions.dismiss()
        editing = item
        let field = Composer(body.look, workspace: URL(fileURLWithPath: "/"), branch: "")
        let capability = body.completions.modelsMenu.vision(item.model)
        field.protectPaste = body.editor.protectPaste
        field.attachments.project = body.state.service?.project == true
        field.attachments.visionUnknown = capability == nil
        field.attachments.vision = capability == true
        field.resolveAlias = body.editor.resolveAlias
        field.aliasError = body.editor.aliasError
        field.update(welcome: false, editable: true, ready: true, active: false, stopping: false,
                     chatOnly: body.state.service?.chatOnly == true, model: "保存到待发消息", placeholder: "编辑消息…")
        field.useParentSurface()
        field.send.identify("保存修改")
        field.send.image = symbol("checkmark")
        let stored = PromptComposition(text: item.text, chips: item.chips ?? []).draft(keepingImages: true)
        field.replace(stored.text)
        field.attachments.items = stored.items
        field.onSubmit = { [weak self] _ in self?.change(.edit, id: id) }
        field.onHeight = { [weak self] in self?.body.needsLayout = true }
        draft = field
        surface.install(field)
        redraw()
        window?.makeFirstResponder(field.input)
    }

    func endEdit(focus: Bool = true) {
        guard let draft else { return }
        draft.pendingRead?.cancel()
        draft.pendingAlias?.cancel()
        draft.removeFromSuperview()
        self.draft = nil
        editing = nil
        if focus && body.editor.input.isEditable { window?.makeFirstResponder(body.editor.input) }
        redraw()
    }

    func position(at frame: NSRect, ceiling: CGFloat) -> CGFloat {
        guard !isHidden else { return 0 }
        let top: CGFloat = retry == nil ? 0 : 30
        let room = max(0, frame.minY - ceiling - 4)
        let height: CGFloat
        if let draft {
            draft.limit = max(90, room - 50)
            height = top + 50 + draft.preferredHeight
        } else {
            height = top + (items.isEmpty ? 8 : 42 + revealed * CGFloat(min(3, items.count)) * 32)
        }
        let h = min(height, room)
        place(frame.minX, frame.minY - h - 7, frame.width, h)
        return h + 7
    }

    override func layout() {
        super.layout()
        surface.frame = bounds
        let upper: CGFloat = 38 + (retry == nil ? 0 : 30)
        host.place(0, 4, bounds.width, draft == nil ? bounds.height - 8 : upper - 4)
        draft?.place(5, upper, bounds.width - 10, bounds.height - upper - 5)
    }

    func handle(_ event: NSEvent) -> Bool {
        if let draft, window?.firstResponder === draft.input {
            if draft.input.hasMarkedText() { return false }
            if event.keyCode == 53 {
                if !busy { endEdit() }
                return true
            }
        }
        let flags = event.modifierFlags.intersection([.option, .shift, .command, .control])
        if let retry, (flags.isEmpty && event.keyCode == 96 || flags == .option && event.keyCode == 15) {
            if !event.isARepeat { change(.retry, id: retry) }
            return true
        }
        if event.keyCode == 36, flags == .option, window?.firstResponder === body.editor.input,
           body.state.interruptible {
            if !event.isARepeat { change(.add, mode: .steer) }
            return true
        }
        return false
    }

    func route(_ text: String) -> Bool {
        guard body.state.interruptible else { return false }
        guard text == body.editor.input.string else { return true }
        change(.add)
        return true
    }

    func change(_ kind: QueueIntent.Kind, id: String? = nil, mode: Delivery = .followUp) {
        guard let conversation = selection, conversation == body.state.selected, !busy, let commit,
              body.editor.input.isEditable, !body.editor.input.hasMarkedText() else { return }
        if kind == .add && !body.editor.literalDraft && (DesktopCommand.isAction(body.editor.input.string) ||
            body.completions.projectMenu.isUnavailable(body.editor.input.string) || (!body.completions.isHidden && body.editor.input.string.hasPrefix("/"))) { return }
        var intent = QueueIntent(kind: kind, conversation: conversation, id: id, mode: mode)
        let editor = kind == .edit ? draft : body.editor
        let version = editor?.inputVersion
        let attachmentIDs = editor?.attachments.items.map(\.id)
        switch kind {
        case .add, .edit:
            guard let editor, !editor.input.hasMarkedText(), !editor.attachments.blocked,
                  kind == .edit ? editing?.id == id : body.state.interruptible else { return }
            if editor.interpreterBlocked {
                body.error.present("此项目未授权直接执行命令，已保留草稿。")
                return
            }
            var kept = [Int]()
            if kind == .edit, let editing {
                // Only tagged images can be removed from the editor. Legacy untagged images must survive.
                let tagged = Set(editing.chips?.compactMap(\.imageIndex) ?? [])
                let visible = Set(editor.attachments.items.compactMap(\.queuedImage))
                kept = (0..<editing.images).filter { !tagged.contains($0) || visible.contains($0) }
                if kept.count != editing.images { intent.keepImages = kept }
            }
            let content = editor.attachments.composition(editor.input.string, kept: kept)
            intent.text = content.text
            intent.chips = content.chips
            intent.images = editor.attachments.images
            guard !kept.isEmpty || !intent.images.isEmpty || !intent.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
            guard intent.text.utf16.count <= 32768 else {
                body.error.present("消息太长，请分段发送。")
                return
            }
            if (kind == .edit ? editing?.mode : mode) == .steer,
               content.chips.contains(where: { $0.reference?.grant != nil }) {
                body.error.present("保护引用只用于独立轮次，请改用轮后发送。")
                return
            }
            imageTitles?.record(editor.attachments.items.orderedImages.map(\.name), conversation: conversation,
                                chips: intent.chips, offset: kept.count)
            if kind == .edit { editor.covered = true }
            else {
                guard editor.modelReady else { return }
                let menu = body.completions.modelsMenu
                if mode == .steer {
                    guard menu.permitsSteer(body.state.active, withImages: !intent.images.isEmpty) else {
                        body.error.present("插话沿用正在执行的模型和档位。请改用轮后发送。")
                        return
                    }
                } else {
                    intent.model = menu.once?.model
                    intent.effort = menu.once?.effort
                    intent.taskModel = menu.taskModel
                }
            }
        case .advance, .remove:
            guard let item = items.first(where: { $0.id == id }), kind != .advance || item.canAdvance else { return }
        case .retry:
            guard let id, retry == id, retried.insert(id).inserted else { return }
        }
        busy = true
        identity = intent.request
        let origin = selectionVersion
        redraw()
        Task { [weak self, weak editor] in
            do {
                let list = try await commit(intent)
                guard let self, identity == intent.request else { return }
                if selection == conversation && selectionVersion == origin {
                    if kind == .add, let editor, editor.inputVersion == version,
                       attachmentIDs == editor.attachments.items.map(\.id) {
                        editor.attachments.items = []
                        editor.replace("")
                        editor.onEdit?("")
                    }
                    if kind == .retry { retry = nil }
                    if kind == .edit { endEdit() }
                    show(list)
                }
            } catch {
                guard let self, identity == intent.request else { return }
                if kind == .retry, let id, case ClientError.service(let reason) = error {
                    if reason == "unsafe_retry" { retry = nil }
                    else { retried.remove(id) }
                }
                if selection == conversation && selectionVersion == origin {
                    body.error.present(error as? ClientError == .service("unsafe_retry")
                        ? "原消息已过期或已清除，无法再次发送。" : "待发操作未确认，请核对最新状态。未自动重发。")
                    if kind == .edit { editor?.covered = false }
                    editor?.attachmentsChanged()
                }
            }
            guard let self, identity == intent.request else { return }
            busy = false
            redraw()
            reload?()
        }
    }
}
