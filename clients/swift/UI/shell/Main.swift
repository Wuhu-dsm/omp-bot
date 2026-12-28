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
private final class DesktopApplication: NSObject, NSApplicationDelegate {
    private var launch: ServiceLaunch?
    private var windows = [ChatWindow]()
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
        let bar = NSMenu()
        let main = NSMenu()
        let edit = NSMenu(title: "编辑")
        let window = NSMenu(title: "窗口")
        for menu in [main, edit, window] {
            let item = NSMenuItem()
            item.submenu = menu
            bar.addItem(item)
        }
        add(main, "新建窗口", #selector(another), "n")
        add(main, "停止后台服务…", #selector(stop))
        main.addItem(.separator())
        main.addItem(withTitle: "隐藏 catboy", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        main.addItem(withTitle: "退出 catboy", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        add(window, "显示主窗口", #selector(show))
        add(window, "会话与服务", #selector(service))
        add(window, "侧边聊天", #selector(sideChat))
        window.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = window
        NSApp.mainMenu = bar

        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = look.trayIcon
        item.button?.toolTip = "catboy"
        let menu = NSMenu()
        add(menu, "显示主窗口", #selector(show))
        add(menu, "新建窗口", #selector(another))
        menu.addItem(.separator())
        add(menu, "停止后台服务…", #selector(stop))
        menu.addItem(withTitle: "退出", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        item.menu = menu
        tray = item
    }

    private func add(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String = "") {
        menu.addItem(withTitle: title, action: action, keyEquivalent: key).target = self
    }

    private func create(_ look: DesktopAppearance, _ config: ServiceLaunch) {
        let item = ChatWindow(look: look, root: config.root, defaults: config.defaults,
                              workspace: config.workspace, branch: config.branch, prepare: config.start)
        item.onClose = { [weak self, weak item] in self?.windows.removeAll { $0 === item } }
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

    @objc private func another() {
        guard let config = launch, !stopping else { return }
        do {
            let look = try DesktopAppearance(directory: config.assets, defaults: config.defaults)
            create(look, config)
        } catch { alert("无法打开窗口", "请检查应用资源是否完整。") }
    }

    @objc private func show() {
        guard let item = active else { another(); return }
        if item.window.isMiniaturized { item.window.deminiaturize(nil) }
        item.window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func service() {
        show()
        active?.body.toggleInspector()
    }

    @objc private func sideChat() {
        show()
        active?.body.aside.open()
    }

    @objc private func stop() {
        guard !stopping, let config = launch else { return }
        NSApp.activate(ignoringOtherApps: true)
        let prompt = NSAlert()
        prompt.messageText = "停止后台服务？"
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
                for item in windows { item.stopAccepted() }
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
