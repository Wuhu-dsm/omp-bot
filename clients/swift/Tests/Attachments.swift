import AppKit

let testPNG = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!

@MainActor
func attachmentChecks(_ body: Workspace, _ action: String) throws -> [Any] {
    let editor = body.editor, input = editor.input
    let shelf = editor.attachments
    editor.update(welcome: true, editable: true, ready: true, active: false, stopping: false,
                  chatOnly: true, model: "loopback", placeholder: "")
    shelf.vision = true
    editor.replace("前后")
    input.setSelectedRange(NSRange(location: 1, length: 0))
    if action == "paste" {
        let samples = [99, 100, 999, 1000].map { String(repeating: "行\n", count: $0) }
            + [1000, 1001].map { String(repeating: "字", count: $0) }
        let styles = samples.map { PasteStyle.classify($0).rawValue }
        editor.pasteText(samples[1])
        guard let first = shelf.items.first else { throw InspectionFailure("missing text capsule") }
        try check(input.string == "前" + first.token + "后" && shelf.composed(input.string) == "前" + samples[1] + "后",
                  "capsule destroyed selection")
        editor.expand(first)
        try check(input.string == "前" + samples[1] + "后", "expand changed surrounding text")
        input.setSelectedRange(.init(location: 1, length: samples[1].utf16.count))
        editor.pasteText(samples[3])
        guard let last = shelf.items.last, let link = URL(string: last.token) else { throw InspectionFailure("missing local URL") }
        try check(editor.localText(link) == samples[3], "unreadable local paste")
        let stale = editor.pasteLocation()
        editor.replace("新输入")
        editor.pasteText("旧内容", at: stale)
        try check(input.string == "新输入", "stale clipboard replaced draft")
        input.setSelectedRange(.init(location: 0, length: 1))
        editor.pasteText(samples[3], raw: true)
        try check(input.string == samples[3] + "输入", "raw paste collapsed or replaced context")
        return styles
    }
    if action == "protect" {
        let secret = "sk-syntheticPrivateValue0123456789"
        try check(ProtectedPaste.matches(secret), "missed sensitive paste")
        try check(!ProtectedPaste.mask(secret).contains(secret), "unmasked sensitive paste")
        editor.pasteText(secret, protection: .cancel)
        let cancelled = input.string
        editor.pasteText(secret, protection: .protect("sample"))
        let named = input.string
        editor.pasteText(secret, protection: .protect(""))
        try check(!input.string.contains(secret) && !shelf.composed(input.string).contains(secret), "leaked protected value")
        editor.pasteText(secret, protection: .original)
        try check(input.string.contains(secret), "explicit original unavailable")
        for name in ["sample", ""] {
            editor.replace("图文 ")
            editor.pasteText(secret, protection: .protect(name))
            try check(input.string.hasPrefix("图文 @s:") && body.completions.isHidden,
                      "resolved reference still intercepts submit")
            var sent = [String]()
            editor.onSubmit = { sent.append($0) }
            if name.isEmpty { editor.send.perform?() } else { input.keyDown(with: key(36, "\r")) }
            try check(sent == [input.string] && !input.string.contains(secret), "resolved paste not sent exactly once")
        }
        return [cancelled, named, editor.secretNames.first ?? ""]
    }
    let png = testPNG
    shelf.add("1.png", bytes: png)
    shelf.add("坏图.png", bytes: png.prefix(8))
    shelf.add("大图.png", bytes: Data(count: 20 * 1024 * 1024 + 1))
    shelf.add("二.png", bytes: png)
    try check(shelf.items.map { $0.failure != nil } == [false,true,true,false], "invalid image accepted")
    shelf.vision = false
    shelf.add("3.png", bytes: png)
    try check(!editor.send.isEnabled && shelf.images.count == 2, "model switch sent or lost media")
    shelf.vision = true
    shelf.removeFailed()
    try check(editor.send.isEnabled && shelf.images.count == 2, "lost media after switch")
    let gallery = ImageGallery([png, png], index: 0)
    gallery.zoom = 1.5
    gallery.step(-1)
    try check(gallery.index == 1 && gallery.zoom == 1.5, "gallery wrap or zoom reset")
    gallery.step(1)
    try check(gallery.index == 0 && ImageGallery.steps == [0.5, 0.75, 1, 1.5, 2], "gallery sizes")
    return shelf.items.map(\.id)
}
