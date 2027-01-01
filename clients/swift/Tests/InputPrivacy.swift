import AppKit
import OmpClient

@MainActor
func checkProtectedInput(_ body: Workspace) async throws -> Any {
    var state = WorkspaceState(selected: "main", connected: true, rights: .edit)
    state.service = try JSONDecoder().decode(ServiceInfo.self, from: Data(
        #"{"configured":true,"running":false,"active":0,"stopping":false,"model":"test","workspace":"/workspace"}"#.utf8))
    body.update(state)
    let field = body.editor, input = field.input
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    let secret = "postgres://demo:DummyExample123@localhost/test"
    try check(board.setString(secret, forType: .string), "pasteboard")
    let revision = board.changeCount
    field.replace("前替换后")
    input.setSelectedRange(NSRange(location: 1, length: 2))
    let location = field.pasteLocation()
    field.pasteText(secret, raw: true, protection: .cancel, at: location)
    try check(field.pasteLocation() == location && input.string == "前替换后" && field.attachments.items.isEmpty,
              "cancel mutated the selection")
    input.setSelectedRange(NSRange(location: 4, length: 0))
    field.pasteText(secret, raw: true, protection: .original, at: location)
    try check(input.string == "前替换后" && field.attachments.items.isEmpty, "late consent replaced another selection")
    input.setSelectedRange(location.range)
    field.pasteText(secret, raw: true, protection: .original)
    try check(input.string == "前" + secret + "后" && board.changeCount == revision && board.string(forType: .string) == secret,
              "only explicit original should paste, without modifying the pasteboard")
    return [true, true, true]
}
