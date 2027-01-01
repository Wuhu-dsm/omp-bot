import AppKit

@MainActor
extension Workspace {
    typealias ChooseWorkspace = (NSWindow, URL, @escaping (URL?) -> Void) -> Void

    private static func openFolder(in window: NSWindow, root: URL, completion: @escaping (URL?) -> Void) {
        let panel = NSOpenPanel()
        panel.title = "打开工作区"
        panel.prompt = "打开"
        panel.directoryURL = root
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = false
        panel.resolvesAliases = false
        panel.allowsMultipleSelection = false
        panel.beginSheetModal(for: window) { response in completion(response == .OK ? panel.url : nil) }
    }

    func bindWorkspacePicker(_ launch: ServiceLaunch, choose: ChooseWorkspace? = nil,
                             open: @escaping (ServiceLaunch) -> Void) {
        let action: () -> Void = { [weak self] in
            guard let self, let window, window.attachedSheet == nil, !editor.input.hasMarkedText(),
                  state.approval == nil, state.review == nil else { return }
            completions.dismiss()
            (choose ?? Self.openFolder)(window, launch.workspace) { [weak self, weak window] url in
                guard let self, let window, self.window === window else { return }
                guard let url else {
                    if editor.input.isEditable { window.makeFirstResponder(editor.input) }
                    return
                }
                do { open(try launch.selectingWorkspace(url)) }
                catch { self.error.present("请选择可访问的工作区文件夹。") }
            }
        }
        sidebar.onWorkspace = action
        let label = editor.workspace
        let button = Action(look, "打开工作区…")
        button.toolTip = (label.toolTip ?? label.value) + "\n在新窗口打开工作区…"
        button.perform = action
        button.frame = label.bounds
        button.autoresizingMask = [.width, .height]
        label.install(button)
    }
}
