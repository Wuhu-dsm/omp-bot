import AppKit
import OmpClient

@main
@MainActor
struct Catboy {
    static func main() async {
        if CommandLine.arguments.contains("--self-test") {
            do { try await PackageSelfTest.run() }
            catch {
                FileHandle.standardError.write(Data("包内自检失败。\n".utf8))
                exit(1)
            }
            return
        }
        launch()
    }

    private static func launch() {
        let app = NSApplication.shared
        let delegate = DesktopApplication()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }
}

@MainActor
private final class DesktopApplication: NSObject, NSApplicationDelegate, WindowMenuTarget, NSMenuItemValidation {
    private var launch: ServiceLaunch?
    private var windows = [ChatWindow]()
    private var configurations = [ObjectIdentifier: ServiceLaunch]()
    private var recent: ServiceLaunch?
    private var currentLaunch: ServiceLaunch? {
        active.flatMap { configurations[ObjectIdentifier($0)] } ?? recent ?? launch
    }
    private var tray: NSStatusItem?
    private var stopping = false
    private var active: ChatWindow? {
        windows.first { $0.window.isKeyWindow } ?? windows.first
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            let config = try ServiceLaunch.current()
            let look = try DesktopAppearance(directory: config.assets, defaults: config.defaults)
            launch = config
            NSApp.applicationIconImage = look.appIcon
            installMenus(look)
            create(look, config)
        } catch {
            alert("无法启动 catboy", "请检查应用包是否完整，并确认本地工作区与配置目录可以访问。")
            NSApp.terminate(nil)
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if stopping { return .terminateCancel }
        for item in windows { item.session.disconnect() }
        return .terminateNow
    }

    private func installMenus(_ look: DesktopAppearance) {
        let menus = WindowMenus(self, projects: launch?.projectPort != nil)
        NSApp.windowsMenu = menus.window
        NSApp.mainMenu = menus.bar
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = look.trayIcon
        item.button?.toolTip = "catboy"
        item.menu = menus.tray
        tray = item
    }

    private func create(_ look: DesktopAppearance, _ config: ServiceLaunch) {
        let item = ChatWindow(look: look, root: config.root, defaults: config.defaults,
                              workspace: config.workspace, branch: config.branch, project: config.isProject, prepare: config.start)
        let id = ObjectIdentifier(item)
        configurations[id] = config
        item.onClose = { [weak self, weak item] in
            guard let self else { return }
            recent = configurations.removeValue(forKey: id)
            windows.removeAll { $0 === item }
        }
        if let launch {
            item.body.bindProjectPicker(launch) { [weak self] selected in self?.openWindow(selected) }
        }
        item.onStop = { [weak self] in self?.stop() }
        item.body.onNewWindow = { [weak self] in self?.another() }
        if let current = active?.window {
            _ = item.window.cascadeTopLeft(from: NSPoint(x: current.frame.minX + 22, y: current.frame.maxY - 22))
        }
        windows.append(item)
        item.window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        item.begin()
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(WindowMenuTarget.openProject), #selector(WindowMenuTarget.sideChat), #selector(WindowMenuTarget.service):
            return active?.starting != true
        default: return true
        }
    }

    func another() {
        guard let config = currentLaunch else { return }
        openWindow(config)
    }

    func openProject() {
        guard !stopping else { return }
        show()
        active?.body.sidebar.onProject?()
    }

    private func openWindow(_ config: ServiceLaunch) {
        guard !stopping else { return }
        do {
            let look = try DesktopAppearance(directory: config.assets, defaults: config.defaults)
            create(look, config)
        } catch { alert("无法打开窗口", "请检查应用资源是否完整。") }
    }

    func show() {
        guard let item = active else { another(); return }
        if item.window.isMiniaturized { item.window.deminiaturize(nil) }
        item.window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func service() {
        show()
        active?.body.toggleInspector()
    }

    func sideChat() {
        show()
        active?.body.aside.open()
    }

    func stop() {
        guard !stopping, let config = currentLaunch else { return }
        NSApp.activate(ignoringOtherApps: true)
        let prompt = NSAlert()
        prompt.messageText = config.projectPort == nil ? "停止后台服务？" : "停止「\(config.workspace.lastPathComponent)」的后台服务？"
        prompt.informativeText = "停止期间不再接收新消息。已接收的任务会继续处理，你仍可审批。处理完毕后服务将退出。"
        prompt.addButton(withTitle: "取消")
        prompt.addButton(withTitle: "停止服务")
        guard prompt.runModal() == .alertSecondButtonReturn else { return }
        stopping = true
        Task {
            defer { stopping = false }
            let session = DesktopSession()
            defer { session.disconnect() }
            do {
                try await session.focus(false)
                try await session.connect(root: config.root)
                _ = try await session.stopService()
                for item in windows where configurations[ObjectIdentifier(item)]?.root == config.root { item.stopAccepted() }
            } catch {
                alert("未能确认停止", "服务可能已经退出。请重新连接后检查任务状态。")
            }
        }
    }

    private func alert(_ title: String, _ detail: String) {
        let box = NSAlert()
        box.messageText = title
        box.informativeText = detail
        box.addButton(withTitle: "好")
        box.runModal()
    }
}
