import AppKit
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
    struct PasteLocation {
        let version: Int
        let range: NSRange
    }

    func pasteLocation() -> PasteLocation { PasteLocation(version: inputVersion, range: input.selectedRange()) }

    func insertCompletion(_ value: String, replacing range: NSRange) {
        insertingCompletion = true
        defer { insertingCompletion = false }
        input.insertText(value, replacementRange: range)
    }

    func startAttachments() {
        recall.shelf = attachments
        input.layoutManager?.delegate = input.badges
        input.chipRanges = { [weak self] in
            guard let self else { return [] }
            let text = input.string
            let files = attachments.items.compactMap { $0.marker(in: text) }
            guard completionChanged != nil, let command = PromptChips.command(in: text) else { return files }
            return [command] + files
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

    func addFiles(_ urls: [URL], at original: PasteLocation? = nil) {
        let before = pendingRead, location = original ?? pasteLocation()
        pendingRead = Task { [weak self] in
            await before?.value
            guard let self, location.version == inputVersion, location.range == input.selectedRange() else { return }
            let limit = AttachmentShelf.budget
            var expected = location
            var groups = [URL: UUID]()
            for url in urls.prefix(32) {
                let file = await Task.detached(priority: .userInitiated) { ChosenFile.read(url, limit: limit) }.value
                guard expected.version == inputVersion, expected.range == input.selectedRange(),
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
                expected = pasteLocation()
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
                guard name.isEmpty || ProtectedPaste.safeName(name) && !text.contains(name) else { NSSound.beep(); return }
                if !name.isEmpty { secretAliases.insert(name) }
                let alias = name.isEmpty ? "临时-" + UUID().uuidString.prefix(6) : name
                insertCompletion("@s:" + alias, replacing: position.range)
                return
            case .original: break
            }
        }
        let style = raw ? PasteStyle.inline : PasteStyle.classify(text)
        if style == .inline { input.insertText(text, replacementRange: position.range) }
        else { insertCapsule(text, local: style == .local) }
    }

    private func askProtection(_ text: String, at location: PasteLocation) {
        guard let window else { return }
        let alert = NSAlert()
        alert.messageText = "检测到可能的敏感内容"
        alert.informativeText = ProtectedPaste.mask(text) + "\n保护只插入引用，原文不会发送或保存。"
        let field = NSTextField(frame: .init(x: 0, y: 0, width: 292, height: 26))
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

    private func insertTag(_ attachment: DraftAttachment) {
        let range = PromptChips.expanded(input.selectedRange(), over: input.chipRanges())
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
            input.insertText(replacement ?? item.text ?? "", replacementRange: range)
        }
        attachments.items.removeAll { $0.id == item.id }
        window?.makeFirstResponder(input)
    }

    private func openAttachment(_ selection: DraftAttachment) {
        guard let window, let item = attachments.current(selection) else { return }
        if let text = item.text {
            let alert = NSAlert(), scroll = NSScrollView(frame: .init(x: 0, y: 0, width: 392, height: 242))
            let field = NSTextView(frame: scroll.bounds)
            field.isRichText = false
            field.string = text
            scroll.hasVerticalScroller = true
            scroll.documentView = field
            alert.messageText = "第 \(item.id) 项 · \(item.caption)"
            alert.accessoryView = scroll
            alert.addButton(withTitle: "保存")
            alert.addButton(withTitle: "取消").keyEquivalent = "\u{1b}"
            alert.addButton(withTitle: "展开")
            let version = inputVersion
            alert.beginSheetModal(for: window) { [weak self] result in
                guard let self, version == inputVersion,
                      let i = attachments.items.firstIndex(where: { $0.id == item.id }) else { return }
                if result == .alertThirdButtonReturn { expand(item, to: field.string) }
                else if result == .alertFirstButtonReturn { attachments.items[i].text = field.string }
            }
        } else {
            let photos = attachments.items.filter { $0.image != nil }
            guard let index = photos.firstIndex(where: { $0.id == item.id }) else { return }
            showImages(photos.compactMap { $0.image?.data }, index: index, names: photos.map(\.name), numbers: photos.map { $0.id })
        }
    }

    func showImages(_ images: [Data], index: Int, names: [String] = [], numbers: [Int?] = []) {
        guard let window, images.indices.contains(index) else { return }
        ImageGallery(images, index: index, names: names, numbers: numbers).show(in: window, theme: theme)
    }
}
