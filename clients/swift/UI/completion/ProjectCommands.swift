import AppKit
import OmpClient

extension PromptCommand {
    // Only built-ins issued by the connected service may open a system page.
    var destination: SettingsRoute? {
        guard kind == "builtin" else { return nil }
        switch name {
        case "model", "switch": return .models
        case "modelpreset": return .presets
        case "settings": return .settings
        case "setup": return .setup
        case "login": return .login
        case "logout": return .accounts
        default: return nil
        }
    }
}

@MainActor
final class ProjectCommands {
    var read: (() async throws -> [PromptCommand])?
    private var task: Task<Void, Never>?
    private var current = [String: PromptCommand]()
    private var deferred = false
    private var parameters = [String: String]()
    private var unavailable = Set<String>()

    private func name(_ text: String) -> String {
        String(text.dropFirst().prefix { !$0.isWhitespace })
    }

    // Keep the SDK names across dismissal. Esc only closes the list.
    func isUnavailable(_ text: String) -> Bool {
        text.hasPrefix("/") && unavailable.contains(name(text))
    }

    func cancel() {
        task?.cancel()
        task = nil
        deferred = false
        current.removeAll()
        parameters.removeAll()
    }

    func deferSubmit() -> Bool {
        guard task != nil else { return false }
        deferred = true
        return true
    }

    private func label(_ command: PromptCommand) -> (String, String) {
        switch command.kind {
        case "file": return ("文件命令", "doc.text")
        case "template": return ("提示模板", "text.quote")
        case "side": return ("侧问命令", "bubble.left.and.bubble.right")
        case "skill": return ("项目技能", "wand.and.stars")
        default:
            return switch command.name {
            case "model": ("模型中心 · 角色、轮换与备用", "cpu")
            case "switch": ("快选当前会话的模型", "arrow.left.arrow.right")
            case "modelpreset": ("切换模型预设", "square.3.layers.3d")
            case "settings": ("设置", "gearshape")
            case "setup": ("配置供应商", "person.badge.plus")
            case "login": ("连接供应商", "key")
            case "logout": ("管理账号与退出登录", "person.crop.circle")
            case "reload": ("重新加载会话配置", "arrow.clockwise")
            case "new": ("新建会话", "square.and.pencil")
            case "tree": ("会话分支", "list.bullet.indent")
            case "branch": ("选择较早回复", "arrow.triangle.branch")
            case "fresh": ("重置供应商连接，保留本地会话", "arrow.turn.up.right")
            case "compact": ("压缩上下文", "arrow.down.right.and.arrow.up.left")
            case "clear": ("清空当前上下文", "eraser")
            case "shake": ("移除上下文中的大块内容", "text.alignleft")
            case "handoff": ("交接当前任务", "arrowshape.turn.up.right")
            case "extended-context": ("扩展上下文", "text.magnifyingglass")
            default: ("仅终端支持", "terminal")
            }
        }
    }

    func search(_ token: String, body: Workspace, bound: Bool,
                show: @escaping ([CompletionItem], Bool) -> Void) {
        cancel()
        guard body.state.service?.canConfigureModels == true, let read else { return }
        let version = body.editor.inputVersion, origin = body.editor.input.selectedRange()
        let selection = body.state.selected
        let first = name(token)
        let hasArguments = token.count > first.count + 1
        task = Task { [weak self, weak body] in
            let items = try? await read()
            guard let self, let body, !Task.isCancelled else { return }
            task = nil
            guard version == body.editor.inputVersion, origin == body.editor.input.selectedRange(),
                  !body.editor.input.hasMarkedText(), body.state.selected == selection else { return }
            if let items {
                unavailable = Set(items.filter { $0.kind == "builtin" && ($0.reason == "unsupported" || $0.destination != nil) }
                    .flatMap { [$0.name] + $0.aliases })
            }
            let result = (items ?? []).compactMap { command -> CompletionItem? in
                let value = "/" + command.name
                guard DesktopCommand(rawValue: value) == nil else { return nil }
                let alias = command.aliases.first { $0.hasPrefix(first) }
                guard command.name.hasPrefix(first) || alias != nil else { return nil }
                let native = command.kind == "builtin"
                if hasArguments && (!native || !(command.name == first || command.aliases.contains(first))) { return nil }
                current[value] = command
                let (label, icon) = self.label(command)
                let why: String
                if command.reason == "read_required" { why = "未授权读取" }
                else if command.reason != nil || native && !bound { why = "桌面未开放" }
                else if let destination = command.destination {
                    if let session = body.completions.modelsMenu.session, destination.available(session) {
                        why = body.state.active?.state.inFlight == true ? "请等待当前任务" : ""
                    } else { why = "当前连接未开放" }
                }
                else if native && body.state.selected == nil { why = "需已选会话" }
                else if native && !body.state.canSend { why = "请等待当前任务" }
                else if hasArguments && !command.arguments { why = "不接受参数" }
                else { why = "" }
                let alternate = command.aliases.first.map { " · /" + $0 } ?? ""
                return .init(value, label + alternate, icon, disabled: !why.isEmpty, status: why)
            }
            let deliver = deferred
            deferred = false
            if hasArguments, let row = result.first, !row.disabled, let command = current[row.value],
               command.destination == .presets {
                let page = body.completions.modelsMenu.directory
                show(presets(command, token: token, page: page), deliver)
            } else {
                show(result.sorted { a, b in
                    if a.disabled != b.disabled { return !a.disabled }
                    return a.value == token && b.value != token
                }, deliver)
            }
        }
    }

    private func presets(_ command: PromptCommand, token: String, page: ModelCenter?) -> [CompletionItem] {
        let args = token.drop(while: { !$0.isWhitespace }).drop(while: \.isWhitespace)
        let prefix = String(args.prefix { !$0.isWhitespace })
        let item = String(args.dropFirst(prefix.count)).trimmingCharacters(in: .whitespaces)
        let children = command.subcommands ?? []
        let base = "/" + command.name + " "
        func row(_ text: String, _ detail: String, _ status: String = "", disabled: Bool = false) -> CompletionItem {
            let value = base + text
            current[value] = command
            return CompletionItem(value, detail, "square.3.layers.3d", disabled: disabled, status: status)
        }
        if args.count == prefix.count {
            return children.filter { $0.name.hasPrefix(prefix) }.map { child in
                let hint = switch child.name {
                case "list": "查看全部预设"
                case "save": "保存当前角色组"
                case "switch": "切换到指定组"
                case "clear": "退出预设，恢复配置"
                case "delete": "删除个人预设"
                default: "预设"
                }
                return row(child.name, hint, child.argument ? "填写预设名" : "")
            }
        }
        guard let child = children.first(where: { $0.name == prefix }) else { return [] }
        if !child.argument {
            return [row(prefix, "预设", item.isEmpty ? "" : "不接受预设名", disabled: !item.isEmpty)]
        }
        if prefix == "save" {
            // Do not echo arbitrary draft input into the menu. The SDK validates
            // the name before any preset is written.
            let value = base + prefix
            parameters[value] = item
            return [row(prefix, "保存当前角色组", item.isEmpty ? "请填写预设名" : "确认名称", disabled: item.isEmpty)]
        }
        return (page?.presets ?? []).filter { item.isEmpty || $0.localizedCaseInsensitiveContains(item) }.map { name in
            let locked = page?.deletable.contains(name) != true
            return row(prefix + " " + name, locked ? "工作区 · 只读" : "个人预设",
                       name == page?.active ? "使用中" : "", disabled: locked && prefix == "delete")
        }
    }

    struct Navigation {
        let value: String
        let argument: String
        let completion: String?
    }

    func navigation(_ value: String, token: String, completing: Bool) -> Navigation? {
        guard let command = current[value], command.destination != nil else { return nil }
        let base = "/" + command.name
        var argument = token.drop(while: { !$0.isWhitespace }).trimmingCharacters(in: .whitespaces)
        var needsName = false
        if command.destination == .presets {
            argument = String(value.dropFirst(base.count)).trimmingCharacters(in: .whitespaces)
            if let text = parameters[value] { argument += " " + text }
            needsName = command.subcommands?.contains { $0.argument && $0.name == argument } == true
        }
        return Navigation(value: base, argument: argument,
                          completion: completing || needsName ? value + " " : nil)
    }

    func resolve(_ selector: String, body: Workspace, consume: @escaping (ModelSelection?) -> Void) {
        let editor = body.editor, version = editor.inputVersion, range = editor.input.selectedRange()
        let menu = body.completions.modelsMenu
        guard let link = menu.session?.connection, link.supportsModelCenter, selector.utf8.count <= 196,
              selector.wholeMatch(of: /[\p{L}\p{N}^@._\/*:-]+/) != nil, !ProtectedPaste.matches(selector) else {
            consume(nil)
            return
        }
        let conversation = body.state.selected
        task = Task { [weak self, weak body, weak menu] in
            let result = try? await link.browseModels(conversation, selector: selector)
            guard !Task.isCancelled, let self, let body, let menu else { return }
            task = nil
            guard version == editor.inputVersion, range == editor.input.selectedRange(),
                  editor.input.isEditable, !editor.input.hasMarkedText(), body.state.canSend,
                  body.state.selected == conversation, menu.session?.connection === link else { return }
            guard let target = result?.match, let item = menu.option(target.model),
                  target.effort.map(item.levels.contains) != false else { consume(nil); return }
            let info = result?.items.first { $0.id == item.id && $0.provider == item.provider }
            let effort = target.effort ?? item.projectedEffort(menu.selected?.effort, from: info)
            consume(ModelSelection(model: target.model, effort: effort))
        }
    }

    func action(_ value: String, token: String, run: ((String, String) -> Bool)?) -> String? {
        guard let command = current[value] else { return nil }
        guard command.kind == "builtin" else { return value + " " }
        let args = token.drop(while: { !$0.isWhitespace }).trimmingCharacters(in: .whitespacesAndNewlines)
        return run?(value, args) == true ? "" : nil
    }
}
