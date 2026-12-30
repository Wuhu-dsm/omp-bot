import AppKit

@MainActor
extension Workspace {
    typealias ChooseProject = (NSWindow, URL, @escaping (URL?) -> Void) -> Void

    private static func openFolder(in window: NSWindow, root: URL, completion: @escaping (URL?) -> Void) {
        let panel = NSOpenPanel()
        panel.title = "打开本地回环项目"
        panel.message = "仅限已授权的本地项目目录。将在新窗口打开，写入前需要确认。"
        panel.prompt = "打开项目"
        panel.directoryURL = root
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = false
        panel.resolvesAliases = false
        panel.allowsMultipleSelection = false
        panel.beginSheetModal(for: window) { response in completion(response == .OK ? panel.url : nil) }
    }

    func bindProjectPicker(_ grant: ServiceLaunch, choose: ChooseProject? = nil,
                           open: @escaping (ServiceLaunch) -> Void) {
        guard grant.projectPort != nil else { return }
        let action: () -> Void = { [weak self] in
            guard let self, let window, window.attachedSheet == nil, !editor.input.hasMarkedText(),
                  state.approval == nil, state.review == nil else { return }
            completions.dismiss()
            (choose ?? Self.openFolder)(window, grant.workspace) { [weak self, weak window] url in
                guard let self, let window, self.window === window else { return }
                guard let url else {
                    if editor.input.isEditable { window.makeFirstResponder(editor.input) }
                    return
                }
                do { open(try grant.selectingProject(url)) }
                catch { self.error.present("请选择已授权目录内的真实项目文件夹，不能使用替身或符号链接。") }
            }
        }
        sidebar.onProject = action
        let label = editor.workspace
        let button = Action(look, "打开本地回环项目…")
        button.toolTip = (label.toolTip ?? label.value) + "\n在新窗口打开本地回环项目…"
        button.perform = action
        button.frame = label.bounds
        button.autoresizingMask = [.width, .height]
        label.install(button)
    }
}
