import AppKit
import OmpClient
import UniformTypeIdentifiers

private enum ChosenFile: Sendable {
    case file(Data), rejected(String)

    static func read(_ url: URL, limit: Int) -> Self {
        guard url.isFileURL else { return .rejected("只支持本地文件") }
        let fd = Darwin.open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return .rejected("无法读取文件") }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else { return .rejected("不支持此文件") }
        guard info.st_size <= limit else { return .rejected("超过 20 MiB") }
        guard let bytes = try? file.read(upToCount: limit + 1), bytes.count == info.st_size
        else { return .rejected("文件为空或内容已变化") }
        return .file(bytes)
    }
}

extension Composer {
    struct PasteLocation: Equatable {
        let version: Int
        let range: NSRange
    }

    func pasteLocation() -> PasteLocation { PasteLocation(version: inputVersion, range: input.selectedRange()) }

    func insertCompletion(_ value: String, replacing range: NSRange) {
        insertingCompletion = true
        defer { insertingCompletion = false }
        input.insertText(value, replacementRange: range)
    }

    func insertReference(_ value: String, kind: String, title: String, replacing range: NSRange,
                         grant: String? = nil, generation: String? = nil) {
        guard let reference = PromptReference.selected(kind: kind, title: title, value: value) else { return }
        insertingCompletion = true
        defer { insertingCompletion = false }
        let selected = PromptReference(kind: reference.kind, title: reference.title, grant: grant, generation: generation)
        insertTag(attachments.mention(selected, value: value), replacing: range)
    }

    func startAttachments() {
        recall.shelf = attachments
        input.layoutManager?.delegate = input.badges
        input.chipRanges = { [weak self] in
            guard let self else { return [] }
            let text = input.string
            let files = attachments.items.compactMap { $0.verbatim ? nil : $0.marker(in: text) }
            guard completionChanged != nil, let command = PromptChips.command(in: input) else { return files }
            return [command] + files
        }
        input.badges.referenceAt = { [weak self] range in
            self?.attachments.items.first { $0.location == range.location }?.reference
        }
        input.badges.open = { [weak self] range in
            guard let self, !input.hasMarkedText(),
                  let item = attachments.items.first(where: { $0.marker(in: input.string) == range }) else { return }
            attachments.open?(item)
        }
        input.onRecall = { [weak self] in
            self?.inputVersion &+= 1
            self?.attachmentsChanged()
        }
        attachments.changed = { [weak self] in self?.attachmentsChanged() }
        attachments.remove = { [weak self] item in self?.expand(item, to: "") }
        attachments.open = { [weak self] item in
            guard let self else { return }
            if let url = item.previewURL, let preview = attachments.preview { preview(url) }
            else { openAttachment(item) }
        }
        attachments.edit = { [weak self] item in self?.openAttachment(item) }
        attachments.expand = { [weak self] item in self?.expand(item) }
        input.registerForDraggedTypes([.fileURL, .png, .tiff])
        input.receivePaste = { [weak self] board, raw in
            guard let self, input.isEditable, !input.hasMarkedText() else { return false }
            let location = pasteLocation()
            if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
               !urls.isEmpty {
                addFiles(urls, at: location)
            } else if let data = board.data(forType: .png) {
                if inputVersion == location.version { insertImage("剪贴板.png", data) }
            } else if let tiff = board.data(forType: .tiff), inputVersion == location.version {
                let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
                insertImage("剪贴板.png", png)
            } else if let text = board.string(forType: .string) {
                pasteText(text, raw: raw, at: location)
            } else { return false }
            return true
        }
    }

    @objc func chooseAttachments() {
        guard let window, input.isEditable, !input.hasMarkedText() else { return }
        let picker = NSOpenPanel()
        picker.allowsMultipleSelection = true
        picker.canChooseDirectories = false
        picker.resolvesAliases = false
        picker.prompt = "添加到草稿"
        let position = pasteLocation()
        picker.beginSheetModal(for: window) { [weak self] result in
            if result == .OK { self?.addFiles(picker.urls, at: position) }
        }
    }

    // Consecutive batches at one caret follow only the insertions made by that queue.
    final class FileAnchor {
        var expected: PasteLocation
        init(_ location: PasteLocation) { expected = location }
    }

    func addFiles(_ urls: [URL], at original: PasteLocation? = nil) {
        let before = pendingRead, location = original ?? pasteLocation()
        guard location == pasteLocation(), input.isEditable, !input.hasMarkedText() else { return }
        let anchor: FileAnchor
        if let readAnchor, readAnchor.expected == location { anchor = readAnchor }
        else { anchor = FileAnchor(location); readAnchor = anchor }
        pendingRead = Task { [weak self] in
            await before?.value
            guard let self, readAnchor === anchor, anchor.expected == pasteLocation() else { return }
            let limit = AttachmentShelf.budget
            var groups = [URL: UUID]()
            for url in urls.prefix(32) {
                let file = await Task.detached(priority: .userInitiated) { ChosenFile.read(url, limit: limit) }.value
                guard readAnchor === anchor, anchor.expected == pasteLocation(),
                      input.isEditable, !input.hasMarkedText(), !Task.isCancelled else { return }
                let name = url.lastPathComponent
                switch file {
                case let .rejected(error): attachments.add(name, bytes: nil, error: error)
                case let .file(data):
                    let type = UTType(filenameExtension: url.pathExtension)
                    let documents = ["md", "json", "xml", "yaml", "csv", "html", "htm", "css"]
                    if type?.conforms(to: .text) == true || documents.contains(url.pathExtension.lowercased()) {
                        guard data.count <= 4 * 32768, let text = String(data: data, encoding: .utf8),
                              text.utf16.count <= 32768, !text.contains("\0")
                        else { attachments.add("文本", bytes: nil, error: "仅支持 32768 字内的 UTF-8 文本"); continue }
                        if ProtectedPaste.matches(text) { pasteText(text); return }
                        let folder = url.deletingLastPathComponent().standardizedFileURL
                        let group = groups[folder] ?? UUID()
                        groups[folder] = group
                        insertCapsule(text, local: true, document: SelectedDocument(url, group: group))
                    } else { insertImage(name, data) }
                }
                anchor.expected = pasteLocation()
            }
            if urls.count > 32 {
                attachments.add("超出单批上限", bytes: nil, error: "每批最多 32 项，另有 \(urls.count - 32) 项未添加")
            }
        }
    }

    func pasteText(_ text: String, raw: Bool = false, protection: ProtectedPaste? = nil, at location: PasteLocation? = nil) {
        let position = location ?? pasteLocation()
        guard input.isEditable, !input.hasMarkedText(), position.version == inputVersion, position.range == input.selectedRange()
        else { return }
        if ProtectedPaste.matches(text) {
            guard let protection else { askProtection(text, at: position); return }
            switch protection {
            case .cancel: return
            case .protect(let name):
                guard name.isEmpty || ProtectedPaste.safeName(name, for: text) else {
                    if window?.isVisible == true { NSSound.beep() }
                    return
                }
                if attachments.project {
                    guard let protectPaste else { return }
                    Task { [weak self] in
                        if let self { await protectPaste(self, text, name, position) }
                    }
                    return
                }
                protect(name, remember: !name.isEmpty, at: position)
                return
            case .original: break
            }
        }
        let style = raw ? PasteStyle.inline : PasteStyle.classify(text)
        if style == .inline { insertLiteral(text, replacing: position.range) }
        else { insertCapsule(text, local: style == .local) }
    }

    private func insertLiteral(_ text: String, replacing range: NSRange) {
        insertCompletion(text, replacing: range)
        attachments.protectPrefix(text, at: range.location, in: input.string)
    }

    var literalDraft: Bool {
        let text = input.string
        guard let first = text.firstIndex(where: { !$0.isWhitespace }) else { return false }
        let start = text[..<first].utf16.count
        return attachments.items.contains { item in
            item.location == start && item.text != nil && item.reference == nil && item.marker(in: text) != nil
        }
    }

    var interpreterBlocked: Bool {
        guard attachments.project && !literalDraft else { return false }
        let text = input.string.drop(while: \.isWhitespace)
        if text.hasPrefix("!") { return true }
        guard text.hasPrefix("$"), let next = text.dropFirst(text.hasPrefix("$$") ? 2 : 1).first else { return false }
        return " \t\r\n".contains(next)
    }

    func bindAliases(_ session: DesktopSession, report: @escaping (String) -> Void) {
        aliasError = report
        resolveAlias = { [weak self, weak session] alias in
            guard let self, let connection = session?.connection else { throw ClientError.disconnected }
            let selected = session?.selection
            let page = try await connection.mentions(token: "@", scope: "s",
                aliases: Array(secretNames.prefix(128)), sessions: [:], protectAlias: alias)
            guard session?.connection === connection, session?.selection == selected else { throw ClientError.staleSelection }
            return page
        }
    }

    // Keep the original paste outside the async task and the lookup request.
    private func protect(_ alias: String, remember: Bool, at position: PasteLocation) {
        pendingAlias?.cancel()
        pendingAlias = Task { [weak self, resolveAlias] in
            guard !Task.isCancelled else { return }
            let page = try? await resolveAlias?(alias)
            guard let self, !Task.isCancelled, position == pasteLocation(), input.isEditable, !input.hasMarkedText(),
                  let window, window.firstResponder === input, !window.isVisible || window.isKeyWindow else { return }
            pendingAlias = nil
            guard let page, let match = page.protection, match.input == alias,
                  page.items.count == 1, let item = page.items.first, item.kind == "s", item.title == match.id,
                  PromptReference.selected(kind: item.kind, title: item.title, value: item.value) != nil else {
                aliasError?("无法创建密钥引用，原文未粘贴。")
                return
            }
            insertReference(item.value, kind: item.kind, title: item.title, replacing: position.range)
            if remember { secretAliases.insert(match.id) }
        }
    }

    private func askProtection(_ text: String, at location: PasteLocation) {
        guard let window else { return }
        let alert = NSAlert()
        alert.messageText = "检测到可能的敏感内容"
        let notice = attachments.project
            ? "保护后仅在本次编辑期间可用。原文只在本机内存中处理，模型只接收占位符。"
            : "保护只插入名称，无法取用原文。原文不会发送或保存。"
        alert.informativeText = ProtectedPaste.mask(text) + "\n" + notice
        let field = NSTextField(frame: .init(x: 0, y: 0, width: 292, height: 26))
        field.font = theme.font(.body)
        field.placeholderString = "可选名称，留空使用临时引用"
        alert.accessoryView = field
        alert.addButton(withTitle: "保护")
        alert.addButton(withTitle: "取消").keyEquivalent = "\u{1b}"
        alert.addButton(withTitle: "粘贴原文")
        alert.beginSheetModal(for: window) { [weak self] reply in
            let action: ProtectedPaste = switch reply {
            case .alertFirstButtonReturn: .protect(field.stringValue)
            case .alertThirdButtonReturn: .original
            default: .cancel
            }
            self?.pasteText(text, protection: action, at: location)
        }
    }

    private func insertCapsule(_ text: String, local: Bool, document: SelectedDocument? = nil) {
        let item = attachments.capsule(text, local: local, document: document, at: input.selectedRange().location)
        insertTag(item)
    }

    private func insertImage(_ name: String, _ bytes: Data?) {
        var item = attachments.imageAttachment(name, bytes: bytes)
        guard item.image != nil else { attachments.items.append(item); return }
        item.token = "〔图片 #\(item.id)〕"
        insertTag(item)
    }

    private func insertTag(_ attachment: DraftAttachment, replacing selection: NSRange? = nil) {
        let range = PromptChips.expanded(selection ?? input.selectedRange(), over: input.chipRanges())
        var item = attachment
        item.location = range.location
        item.countPriorCopies(in: input.string)
        input.insertText(item.token, replacementRange: range)
        if item.marker(in: input.string) != nil { attachments.items.append(item) }
    }

    func localText(_ url: URL) -> String? {
        guard url.scheme == "local" else { return nil }
        if let selected = attachments.selectedDocument(url) { return selected.text }
        return attachments.items.first(where: { $0.previewURL == url })?.text
    }

    func expand(_ selection: DraftAttachment, to replacement: String? = nil) {
        guard input.isEditable, !input.hasMarkedText(), let item = attachments.current(selection) else { return }
        if let range = item.marker(in: input.string) {
            insertLiteral(replacement ?? item.text ?? "", replacing: range)
        }
        attachments.items.removeAll { $0.id == item.id }
        window?.makeFirstResponder(input)
    }

    private func openAttachment(_ selection: DraftAttachment) {
        guard let window, let item = attachments.current(selection) else { return }
        if let ref = item.reference {
            input.badges.present(AttachmentPreview(theme, text: "", label: "", reference: ref), window)
        } else if let text = item.text {
            let version = inputVersion
            let panel = AttachmentPreview(theme, text: text, label: item.token) { [weak self] action, value in
                guard let self, input.isEditable, version == inputVersion,
                      let i = attachments.items.firstIndex(where: { $0.id == item.id && $0.text == text }) else { return }
                if action == .expand { expand(item, to: value) }
                else { attachments.items[i].text = value }
            }
            input.badges.present(panel, window)
        } else {
            gallery(for: item)?.show(in: window, theme: theme)
        }
    }

    func gallery(for item: DraftAttachment) -> ImageGallery? {
        let photos = attachments.items.filter { $0.image != nil }
        guard let index = photos.firstIndex(where: { $0.id == item.id }) else { return nil }
        return ImageGallery(photos.compactMap { $0.image?.data }, index: index,
                            names: photos.map(\.name), numbers: photos.map { $0.id })
    }

    func showImages(_ images: [Data], index: Int, names: [String] = [], numbers: [Int?] = []) {
        guard let window, images.indices.contains(index) else { return }
        ImageGallery(images, index: index, names: names, numbers: numbers).show(in: window, theme: theme)
    }
}
