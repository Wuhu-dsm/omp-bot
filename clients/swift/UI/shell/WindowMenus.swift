import AppKit

@MainActor @objc protocol WindowMenuTarget: AnyObject {
    func another()
    func openProject()
    func stop()
    func show()
    func service()
    func sideChat()
}

@MainActor
struct WindowMenus {
    let bar = NSMenu()
    let main = NSMenu()
    let edit = NSMenu(title: "编辑")
    let window = NSMenu(title: "窗口")
    let tray = NSMenu()

    init(_ target: WindowMenuTarget, projects: Bool) {
        func add(_ menu: NSMenu, _ title: String, _ action: Selector, _ key: String = "") {
            menu.addItem(withTitle: title, action: action, keyEquivalent: key).target = target
        }
        for menu in [main, edit, window] {
            let item = NSMenuItem()
            item.submenu = menu
            bar.addItem(item)
        }
        add(main, "新建窗口", #selector(WindowMenuTarget.another), "n")
        if projects { add(main, "打开本地回环项目…", #selector(WindowMenuTarget.openProject), "o") }
        add(main, "停止后台服务…", #selector(WindowMenuTarget.stop))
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
        add(window, "显示主窗口", #selector(WindowMenuTarget.show))
        add(window, "会话与服务", #selector(WindowMenuTarget.service))
        add(window, "侧边聊天", #selector(WindowMenuTarget.sideChat))
        window.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        add(tray, "显示主窗口", #selector(WindowMenuTarget.show))
        add(tray, "新建窗口", #selector(WindowMenuTarget.another))
        tray.addItem(.separator())
        add(tray, "停止后台服务…", #selector(WindowMenuTarget.stop))
        tray.addItem(withTitle: "退出", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
    }
}
