import AppKit
import OmpClient
import SwiftUI

@MainActor
func providerPanel(_ action: String, root: URL, assets: URL) async throws -> [String] {
    let defaults = DesktopDefaults(root: root)
    let look = try DesktopAppearance(directory: assets, defaults: defaults)
    if action == "provider-panel-oauth-focus" {
        return try await checkProviderFocus(action, root: root, defaults: defaults, look: look)
    }
    let session = DesktopSession()
    defer { session.disconnect() }
    try await session.connect(root: root)
    let guide = action.hasSuffix("-live-start") || action.hasSuffix("-session") || action.hasSuffix("-desktop") ||
        action == "provider-panel-oauth-guide"
    if !guide && !action.hasSuffix("-empty") { try await session.select("main") }
    var keys: ((NSEvent) -> Bool)?
    var shown: SettingsRoute?
    var closed = 0, edits = 0, refreshes = 0
    let context = SettingsContext(session: session, look: look, defaults: defaults, editing: {
        edits += 1
        if session.selection == nil { try await session.select("main") }
        guard let link = session.connection, let current = session.selection,
              session.access == .edit else { throw ClientError.readOnly }
        return (link, current)
    }, show: { shown = $0 }, close: { closed += 1 }, refresh: { refreshes += 1 }, settingsKeys: { keys = $0 })
    let accountBilling = action == "billing-panel-personal-accounts"
    let customProvider = action == "provider-panel-oauth-custom-manage"
    let frame = NSRect(x: 0, y: 0, width: 608, height: accountBilling ? 1200 : customProvider ? 690 : 448)
    let window = NSWindow(contentRect: frame, styleMask: .borderless, backing: .buffered, defer: true)
    defer { window.contentView = nil }
    func tap(_ code: UInt16) throws {
        try check(keys?(key(code, "")) == true, "ignored panel key \(code)")
    }
    if action.hasPrefix("billing-panel-") {
        let flow = BillingFlow(context: context)
        if accountBilling {
            let host = NSHostingView(rootView: BillingContent(flow: flow).environment(\.accessibilityEnabled, true))
            host.matchContainer()
            host.frame = frame
            window.contentView = host
            host.layoutSubtreeIfNeeded()
            try await wait { flow.report != nil && !flow.meter.loading }

            func checkAccount(_ id: String, contains expected: [String], excludes old: String? = nil) throws {
                host.layoutSubtreeIfNeeded()
                guard let group = panelControl(in: host, named: "quota-account-local:" + id) else {
                    throw InspectionFailure("missing visible quota group for account " + id)
                }
                var values = Set<String>()
                var visited = Set<ObjectIdentifier>()
                func collect(_ item: AnyObject) {
                    guard visited.insert(ObjectIdentifier(item)).inserted else { return }
                    if let label = item.accessibilityLabel?() { values.insert(label) }
                    if let value: String = item.accessibilityValue?() { values.insert(value) }
                    for child in item.accessibilityChildren?() ?? [] { collect(child as AnyObject) }
                }
                collect(group)
                try check(expected.allSatisfy { values.contains($0) } && old.map { !values.contains($0) } != false,
                          "quota shown under the wrong account " + id + ": " + values.sorted().joined(separator: ","))
            }

            try checkAccount("101", contains: ["个人一号额度", "17"], excludes: "个人二号额度")
            try checkAccount("102", contains: ["个人二号额度", "0"], excludes: "个人一号额度")
            try checkAccount("103", contains: ["供应商暂未返回额度。"])
            flow.refresh()
            try await wait { !flow.meter.loading }
            try checkAccount("102", contains: ["供应商暂未返回额度。"], excludes: "个人二号额度")
            try checkAccount("101", contains: ["个人一号额度", "17"])
            try tap(53)
            try check(closed == 1 && edits == 0 && refreshes == 0, "billing modified a conversation")
            return [action]
        }
        let host = NSHostingView(rootView: BillingContent(flow: flow))
        host.matchContainer()
        host.frame = frame
        window.contentView = host
        host.layoutSubtreeIfNeeded()
        try await wait { keys != nil && flow.report != nil && !flow.meter.loading }
        try check(!window.isVisible && host.bounds.width == 608 && !flow.meter.failed, "billing shell not ready")
        if action == "billing-panel-live" {
            guard let active = flow.currentBudget, let identity = flow.accounts.first,
                  let item = flow.currentModel else { throw InspectionFailure("missing live budget") }
            try check(active.paused && active.remaining == 0 && active.model == item.id, "budget changed on reopen")
            try check(flow.report?.totalRequests == 1 && flow.report?.days.contains { $0.requests == 1 && $0.level > 0 } == true,
                      "live SDK day not measured")
            flow.tab = .details
            flow.filter = identity.id
            guard let row = flow.rows.first, row.model == item.id, row.provider == item.provider,
                  row.requests == 1, flow.rows.count == 1 else { throw InspectionFailure("lost attribution") }
            try check(flow.confirmedAccount == identity, "live receipt lost current account")
            try check(edits == 0 && refreshes == 0, "inspection acquired edit rights")
            return [row.model, identity.id] + row.counts
        }
        if action.hasSuffix("-personal") {
            try check(flow.limits.count == 2 && flow.budgets.isEmpty, "wrong authorization domain")
            let latest = flow.limits[1]
            try check(flow.limits.first?.remaining == 20 && latest.remaining == 0 && latest.unit == "credits" &&
                      latest.durationMs == 18_000_000 && latest.status == "exhausted", "lost raw quota window")
            try check(flow.report?.details?.quota?.resetCredits?.redeemableCount == 0, "missing reset credit")
            flow.refresh()
            try await wait { !flow.meter.loading }
            try check(flow.limits.count == 2 && flow.limits[0].remaining == nil && flow.limits[1].remaining == 0,
                      "refresh kept prior amount or inferred zero")
            flow.refresh()
            try await wait { !flow.meter.loading }
            try check(flow.meter.failed && flow.report == nil && flow.limits.isEmpty, "service error retained balance")
            flow.refresh()
            try await wait { !flow.meter.loading }
            try check(flow.report?.quotaStatus == "unavailable" && flow.limits.isEmpty, "unavailable reused balance")
        } else {
            try check(flow.project && flow.currentBudget?.paused == true && flow.currentBudget?.remaining == 0,
                      "lost paused budget")
            try check(flow.report?.days.count == 370 && flow.report?.days.last?.level == 4, "missing SDK calendar")
            try tap(123)
            try tap(126)
            try check(flow.day == 361, "heatmap moved to wrong day")
            flow.tab = .details
            try check(host.rootView.requestTitle(flow.rows) == "请求记录 · 3 条",
                      "unfiltered activity must count SDK records, including failed requests")
            try check(flow.rows.count == 2 && flow.rows.first?.counts == ["8", "0", "6", "2"] &&
                      flow.rows.last?.counts == ["—", "—", "—", "—"], "missing metrics merged into observed totals")
            try check(flow.advisors.count == 1 && flow.advisors[0].requests == 1, "advisor should be separate")
            guard let policy = flow.accounts.first else { throw InspectionFailure("missing account") }
            try check(flow.confirmedAccount == policy, "missing authorized account")
            flow.filter = policy.id
            try await checkDisplayUpdates(host, flow.objectWillChange, appearance: look.toggleTheme)
            try check(flow.tab == .details && flow.filter == policy.id && edits == 0 && refreshes == 0,
                      "billing display change lost account, tab or isolation")
            try check(host.rootView.requestTitle(flow.rows) == "请求记录 · 1 条",
                      "filtered activity must include only records with confirmed ownership")
            try check(flow.rows.count == 1 && flow.rows[0].requests == 1 && flow.rows[0].counts == ["8", "0", "6", "2"] &&
                      flow.rows[0].cost == 0 && flow.advisors.isEmpty, "filtered aggregate invented or lost attribution")
            flow.tab = .limits
            try check(policy.priority == 0 && policy.reservePct == 12 && flow.limits.isEmpty &&
                      flow.budgets.count == 1 && flow.budgets.first?.limit == 4, "policy and project limit mixed")
            flow.refresh()
            try await wait { !flow.meter.loading }
            try check(flow.accounts.first?.id == policy.id && flow.accounts.first?.provider != policy.provider,
                      "expected a reassigned alias")
            try check(flow.confirmedAccount == nil, "reassigned alias inherited the old session receipt")
            try check(flow.filter.isEmpty, "filter moved to an unrelated provider")
        }
        try tap(53)
        try check(closed == 1 && edits == 0 && refreshes == 0, "billing modified a conversation")
        return [action]
    }
    let route: SettingsRoute = guide ? .setup : (action.hasSuffix("-manage") || action.hasSuffix("-live-restore") || action.hasSuffix("-live-finish")) ? .accounts : .login
    let browserFailsOnce = action == "provider-panel-oauth-cancel-manage"
    var browserURLs = [URL]()
    let flow = ProviderFlow(context: context, route: route) { url in
        browserURLs.append(url)
        return !browserFailsOnce || browserURLs.count > 1
    }
    let host = NSHostingView(rootView: ProviderContent(flow: flow).environment(\.accessibilityEnabled, true))
    host.matchContainer()
    host.frame = frame
    window.contentView = host
    host.layoutSubtreeIfNeeded()
    try await wait { keys != nil && flow.loaded }
    try check(!window.isVisible && host.bounds.width == 608 && edits == 0, "browse changed the session or opened UI")
    if customProvider {
        func press(_ title: String) async throws {
            var button: AnyObject?
            try await wait {
                host.layoutSubtreeIfNeeded()
                button = panelControl(in: host) {
                    $0.accessibilityRole?() == .button && $0.isAccessibilityEnabled?() == true &&
                        $0.accessibilityLabel?()?.hasPrefix(title) == true
                }
                return button != nil
            }
            try check(button?.accessibilityPerformPress?() == true, "could not activate " + title)
        }
        func enterFocused(_ value: String, into field: KeyPath<CustomProviderDraft, String>, line: Int = #line) async throws {
            let original = flow.customDraft[keyPath: field]
            try await wait(line) {
                host.layoutSubtreeIfNeeded()
                guard let editor = window.firstResponder as? NSTextView else { return false }
                return editor.isFieldEditor && editor.string == original
            }
            guard let editor = window.firstResponder as? NSTextView else { throw InspectionFailure("lost form focus") }
            editor.insertText(value, replacementRange: NSRange(location: 0, length: original.utf16.count))
            try await wait(line) { flow.customDraft[keyPath: field] == value }
        }
        func checkSecretField(line: Int = #line) async throws {
            let key = flow.customDraft.key
            var exposed: String?
            try await wait(line) {
                host.layoutSubtreeIfNeeded()
                guard let input = panelControl(in: host, matching: {
                    $0.accessibilityRole?() == .textField && $0.accessibilitySubrole?() == .secureTextField
                }) else { return false }
                exposed = input.accessibilityValue?()
                return (exposed ?? "").isEmpty == key.isEmpty
            }
            try check(key.isEmpty || exposed?.contains(key) == false, "unmasked custom provider key")
        }
        try await press("新增供应商")
        try check(flow.page == .customEdit && flow.customDraft.adding, "add did not open the form")
        try await enterFocused("custom-fixture", into: \.identifier)
        flow.customDraft.address = "https://custom.invalid/v1"
        flow.customDraft.key = "synthetic-panel-key"
        try await checkSecretField()
        flow.customDraft.models = [.init(identifier: "demo", name: "示例模型")]
        try await press("保存")
        try await wait { flow.page == .accounts && !flow.busy && flow.customDirectory?.items.count == 1 }
        try await press("选择模型")
        try check(shown == .models, "saved custom models could not open the model picker")
        try await press("编辑 custom-fixture")
        try check(flow.customDraft.key.isEmpty && flow.customDraft.hasKey, "saved key was visible in edit")
        try await checkSecretField()
        try await press("取消")
        try await wait { flow.page == .accounts && flow.customError == nil }
        try await press("编辑 custom-fixture")
        try await enterFocused("https://updated.invalid/v1", into: \.address)
        try await press("保存")
        try await wait { flow.page == .accounts && !flow.busy &&
            flow.customDirectory?.items.first?.baseUrl == "https://updated.invalid/v1" }
        try await press("删除 custom-fixture")
        try check(flow.page == .customDelete && flow.customDirectory?.items.count == 1, "delete skipped confirmation")
        try await press("取消")
        try await press("删除 custom-fixture")
        try await press("删除供应商")
        try await wait { flow.page == .accounts && !flow.busy && flow.customDirectory?.items.isEmpty == true }
        try check(edits == 3 && refreshes == 3, "provider changes did not refresh exactly once per confirmation")
        return [action]
    }
    if action == "provider-panel-manage" {
        let icons = try FileManager.default.contentsOfDirectory(at: assets.appendingPathComponent("providers"),
                                                                includingPropertiesForKeys: nil)
        try check(!icons.isEmpty, "missing provider artwork")
        for icon in icons where icon.pathExtension == "svg" {
            guard let image = NSImage(contentsOf: icon), image.isValid, image.size.width > 0, image.size.height > 0
            else { throw InspectionFailure("invalid provider artwork " + icon.lastPathComponent) }
        }
    }
    if action == "provider-panel-stale-manage" {
        try check(flow.blocked && flow.selected?.status == "已过期", "missing expired identity")
        flow.askToLogout()
        try check(flow.page == .accounts && edits == 0, "expired credential offered sign out")
        let former = flow.selected?.login?.id
        flow.askToRestore()
        try check(flow.page == .directory && edits == 0, "stale pin offered a no-op restore")
        try check(former == "device", "expired sign-in mislabeled as preset")
        return [action]
    }
    if action.hasPrefix("provider-panel-oauth-") {
        func press(_ label: String, line: Int = #line) async throws {
            var button: AnyObject?
            try await wait(line) {
                host.layoutSubtreeIfNeeded()
                button = panelControl(in: host) {
                    $0.accessibilityRole?() == .button && $0.isAccessibilityEnabled?() == true &&
                        $0.accessibilityLabel?()?.hasPrefix(label) == true
                }
                return button != nil
            }
            try check(button?.accessibilityPerformPress?() == true, "could not activate \(label)", line: line)
        }
        let sdkPage = URL(string: "https://demo.invalid/verify")!
        let adding = action == "provider-panel-oauth-live-manage"
        let previous = adding ? ["local:1"] : []
        try check(flow.accounts.map(\.id) == previous && flow.options.isEmpty == !adding,
                  "browse changed the existing personal accounts or model")
        flow.connect()
        try await press("Other")
        try check(flow.page == .directory && flow.focus == "disabled", "the first click should only select a group")
        try await press("本地授权")
        try check(flow.page == .directory && flow.focus == "password", "selecting another group entered it too early")
        try await press("本地授权")
        try check(flow.page == .methods && edits == 0, "pressing the selected group did not show its methods")
        if action == "provider-panel-oauth-input" {
            try await press("设备授权")
            if flow.page == .methods { try await press("设备授权") }
            try await wait { flow.providerInput != nil }
            guard let input = flow.providerInput else { throw InspectionFailure("missing SDK input") }
            try check(input.secret && input.message == "合成密钥输入", "SDK input metadata was lost")
            host.layoutSubtreeIfNeeded()
            try check(flow.page == .authorize && flow.authorizing && flow.restriction == nil && browserURLs == [sdkPage],
                      "the native wizard did not stay in the authorized input step")
            flow.answer(input, value: "sk-isolated-ui-fixture")
            try await wait { !flow.busy }
            try check(flow.page == .connected && flow.providerInput == nil && browserURLs == [sdkPage],
                      "the answered SDK prompt did not finish")
            let wizard = ProviderFlow(context: context, route: .setup)
            await wizard.open()
            guard let saved = wizard.selected, saved.account?.pinnable == false
            else { throw InspectionFailure("missing saved key account") }
            wizard.select(saved)
            try check(wizard.wizardAccount.isEmpty && wizard.canContinue, "setup tried to pin an SDK-managed key")
            return [action]
        }
        try await press("独立密钥")
        try check(flow.page == .methods && edits == 0, "first click on a different method committed")
        try await press("独立密钥")
        try check(flow.page == .authorize && flow.restriction != nil && edits == 0 && browserURLs.isEmpty,
                  "restricted method started a browser handoff")
        try tap(53)
        try await press("设备授权")
        try check(flow.page == .methods && edits == 0 && browserURLs.isEmpty, "device method activated without confirmation")
        if guide { try tap(36) }
        else { try await press("设备授权") }
        try await wait { flow.deviceAuthorization != nil || !flow.busy }
        try check(flow.deviceAuthorization?.instructions == "合成设备提示" && browserURLs == [sdkPage] && edits == 1,
                  "confirming the device method did not open the SDK page once")
        try check(flow.authorizing && flow.accounts.map(\.id) == previous && flow.options.isEmpty == !adding,
                  "pending grant modified the visible accounts or models")
        if browserFailsOnce {
            try check(flow.error != nil, "failed automatic browser launch was hidden")
            try await press("重新打开授权页")
            try check(browserURLs == [sdkPage, sdkPage] && flow.error == nil, "manual browser retry did not recover")
            try tap(53)
            try await wait { closed == 1 && !flow.busy }
            try check(flow.page != .connected && flow.deviceAuthorization == nil && refreshes == 0 && browserURLs.count == 2,
                      "cancelled browser login reopened the sheet")
            return [action]
        }
        try await wait { !flow.busy }
        try check(flow.error == nil && flow.page == .connected && flow.deviceAuthorization == nil && browserURLs == [sdkPage],
                  "browser authorization did not complete")
        try tap(36)
        if guide {
            try check(closed == 1 && edits == 1 && flow.model != nil, "setup required extra steps for its one default model")
            return [action]
        }
        try check(flow.page == .accounts && flow.accounts.map(\.id) == ["local:1", "local:2"] &&
                  flow.selected?.logoutAccount == "2" && !flow.options.isEmpty,
                  "the confirmed browser identity was not selected for local sign-out")
        flow.askToLogout()
        try tap(53)
        try check(flow.page == .accounts && flow.selected?.canLogout == true && edits == 1,
                  "cancelled local sign-out changed the account")
        flow.askToLogout()
        try tap(36)
        try await wait { !flow.busy }
        try check(flow.error == nil && flow.accounts.map(\.id) == previous && !flow.options.isEmpty,
                  "local sign-out changed the other authorized identity or its models")
        return [action]
    }
    if action.hasPrefix("provider-panel-live-") {
        if action.hasSuffix("-finish") {
            try check(flow.accounts.count == 1 && flow.selected?.login != nil, "missing last identity")
            flow.askToLogout()
            try tap(36)
            try await wait { !flow.busy }
            try check(flow.error == nil && flow.accounts.isEmpty && flow.options.isEmpty, "logout blocked empty catalog")
            flow.connect()
            try check(flow.page == .directory && !flow.groups.isEmpty, "empty catalog blocked login")
            let state = flow.groups.flatMap(\.methods).flatMap(\.accounts).first?.state
            return [state?.rawValue ?? ""]
        }
        if action.hasSuffix("-restore") {
            let former = flow.fixed
            try check(former != nil && flow.selected?.account?.id == former, "fixed account not selected on reopen")
            flow.askToLogout()
            try tap(36)
            try await wait { !flow.busy }
            try check(flow.blocked && flow.fixed == former, "lost account silently replaced")
            flow.askToRestore()
            try tap(36)
            try await wait { !flow.busy }
            guard flow.fixed == nil, let only = flow.accounts.first, let id = only.account?.id,
                  let model = flow.catalog?.model, flow.accounts.count == 1 else { throw InspectionFailure("restore") }
            return [only.owner.id, id, model]
        }
        try check(!guide || flow.accounts.isEmpty && flow.options.isEmpty, "unexpected preset")
        flow.connect()
        try tap(36)
        try tap(36)
        try check(flow.page == .authorize && flow.restriction == nil, "failed to select SDK login")
        try tap(36)
        try await wait { !flow.busy }
        try check(flow.page == .connected && flow.error == nil, "failed to activate SDK account")
        try tap(36)
        guard let selected = flow.selected, let account = selected.account?.id,
              let catalog = flow.catalog else { throw InspectionFailure("no available account") }
        if guide {
            try tap(36)
            try check(flow.page == .models && flow.options.count == 2, "wizard lost granted model")
            try tap(125)
            try tap(36)
            try check(flow.page == .review && flow.wizardAccount == account, "lost selected account")
            flow.alsoDefault = true
            try tap(36)
            try await wait { !flow.busy }
            try check(flow.page == .desktop && closed == 0, "desktop review unavailable")
            try tap(36)
        } else {
            try check(flow.page == .accounts && flow.fixed != account && selected.login != nil, "bad switch candidate")
            flow.askToPin()
            try tap(36)
        }
        try await wait { !flow.busy }
        try check(flow.error == nil && (guide ? closed == 1 : flow.fixed == account), "switch not applied")
        return [selected.owner.id, account, guide ? flow.model?.id ?? "" : catalog.model]
    }
    if guide {
        func checkSteps(_ current: Int, line: Int = #line) async throws {
            let names = ["连接账号", "默认模型", "确认"]
            var steps = [(String, Bool)]()
            try await wait(line) {
                host.layoutSubtreeIfNeeded()
                steps.removeAll()
                _ = panelControl(in: host, hitTest: false) { element in
                    guard element.accessibilityRole?() == .staticText,
                          let value: String = element.accessibilityValue?(),
                          names.contains(where: { value.hasSuffix($0) }) else { return false }
                    steps.append((value, element.isAccessibilitySelected?() == true))
                    return steps.count == names.count
                }
                return steps.count == names.count && steps[current].0.hasPrefix(String(current + 1))
                    && steps[current].1
            }
            try check(steps.filter { $0.1 }.count == 1, "wizard has multiple selected steps \(steps)", line: line)
            for (index, step) in steps.enumerated() {
                try check(step.0.hasSuffix(names[index]) && step.0.contains("已完成") == (index < current),
                          "wizard step lost its name or progress \(steps)", line: line)
            }
        }
        try check(session.selection == nil && flow.page == .intro, "wizard created a session on read")
        guard let first = flow.accounts.first else { throw InspectionFailure("no accounts") }
        flow.select(first)
        try await checkSteps(0)
        try tap(36)
        try check(flow.page == .models && flow.options.count == 2, "missing authorized models")
        try await checkSteps(1)
        let account = panelControl(in: host) { $0.accessibilityRole?() == .popUpButton }
        let alias: String? = account?.accessibilityValue?()
        try check(account?.accessibilityLabel?() == "当前会话账号" && alias == "starter",
                  "incorrect account menu label or selected alias")
        try tap(125)
        try tap(36)
        try check(flow.page == .review && flow.model?.id == "second" && edits == 0, "choice applied early")
        try await checkSteps(2)
        try tap(53)
        try check(flow.page == .models && edits == 0, "back changed a preference")
        try await checkSteps(1)
        try tap(36)
        let desktop = action.hasSuffix("-desktop")
        flow.alsoDefault = desktop
        try tap(36)
        try await wait { !flow.busy }
        if action == "provider-panel-denied-desktop" {
            try check(closed == 0 && edits == 1 && refreshes == 1 && flow.error?.contains("当前会话已设置") == true,
                      "lost partial session success")
            return [action]
        }
        if desktop {
            try check(closed == 0 && flow.page == .desktop && edits == 1, "desktop default was not separately reviewed")
            try tap(36)
            try await wait { !flow.busy }
        }
        try check(closed == 1 && refreshes > 0 && flow.error == nil, "session configuration failed")
        return [action]
    }

    if route == .accounts { flow.connect() }
    flow.query = "密钥"
    if action == "provider-panel-observe" {
        let focus = flow.focus
        try await checkDisplayUpdates(host, flow.objectWillChange, appearance: look.toggleTheme)
        try check(flow.query == "密钥" && flow.focus == focus && !flow.busy && edits == 0,
                  "display change lost the provider search or repeated authorization")
    }
    try check(flow.groups.count == 1 && flow.groups.first?.title == "Local", "method filter and group selection diverged")
    try tap(36)
    try check(flow.page == .methods, "group skipped method choice")
    try tap(36)
    try check(flow.page == .authorize && flow.restriction?.contains("密钥") == true, "wrong credential provider inherited alias")
    flow.proceed()
    try check(!flow.busy && edits == 0, "restricted method submitted")
    try tap(53)
    try tap(125)
    try tap(36)
    try check(flow.page == .authorize && flow.method?.id == "device", "wrong keyboard selection")
    if action.hasSuffix("-observe") || action.hasSuffix("-empty") {
        flow.proceed()
        try check(flow.restriction != nil && !flow.busy && edits == 0, "unauthorized connection")
        return [action]
    }
    try tap(36)
    if action.hasSuffix("-cancel") {
        try await wait { flow.authorizing }
        try tap(53)
        try await wait { closed == 1 && !flow.busy }
        try check(refreshes == 0 && flow.page != .connected, "late login reopened closed panel")
        return [action]
    }
    try await wait { !flow.busy }
    try check(flow.page == .connected && flow.error == nil, "account was not added")
    try tap(36)
    try check(flow.page == .accounts && flow.selected?.account?.id == "second-id", "new account not selected")
    flow.askToPin()
    try check(flow.page == .pin && edits == 1, "pin skipped confirmation")
    try tap(36)
    try await wait { !flow.busy }
    try check(flow.fixed == "second-id" && flow.page == .accounts, "account not pinned")
    try tap(126)
    try await wait {
        host.layoutSubtreeIfNeeded()
        return panelControl(in: host) {
            $0.accessibilityRole?() == .button && $0.accessibilityLabel?()?.hasPrefix("starter ·") == true &&
                $0.isAccessibilitySelected?() == true
        } != nil
    }
    let pinned = panelControl(in: host) {
        $0.accessibilityRole?() == .button && $0.accessibilityLabel?()?.hasPrefix("second-id ·") == true
    }
    try check(pinned?.isAccessibilitySelected?() == false && pinned?.accessibilityLabel?()?.contains("已固定") == true,
              "pinned account must stay marked without following the cursor")
    try tap(125)
    flow.askToLogout()
    try check(flow.page == .logout && edits == 2, "logout skipped confirmation")
    try tap(36)
    try await wait { !flow.busy }
    try check(flow.blocked && flow.accounts.count == 2 && flow.page == .accounts, "lost blocked binding after local sign-out")
    flow.askToRestore()
    try tap(36)
    try await wait { !flow.busy }
    try check(flow.fixed == nil && !flow.blocked && refreshes == 4, "automatic choice not restored")
    return [action]
}

@MainActor
private func checkProviderFocus(_ action: String, root: URL, defaults: DesktopDefaults,
                                look: DesktopAppearance) async throws -> [String] {
    let client = ChatWindow(look: look, root: root, defaults: defaults, workspace: root.appendingPathComponent("workspace"),
                            branch: "验收", project: false, prepare: {})
    defer { client.window.close() }
    try await client.open()
    try await client.session.select("main")
    try await client.session.focus(true)
    let body = client.body, window = client.window, input = body.editor.input
    try await wait { input.isEditable && body.settingsPanel == nil }
    let draft = "保留草稿"
    let selection = NSRange(location: 1, length: 2)
    try check(window.makeFirstResponder(input), "draft editor could not hold focus before login")
    input.insertText(draft, replacementRange: input.selectedRange())
    input.setSelectedRange(selection)
    try check(client.present(.login), "native login panel did not open")
    try client.enableSettingsAccess()
    try await client.pressSetting("查看登录方式", activate: false)
    try check(body.handle(key(36, "\r")), "provider list did not handle Return")
    try await client.pressSetting("登录", activate: false)
    try check(body.handle(key(36, "\r")), "provider method did not handle Return")
    try await client.pressSetting("取消", activate: false)
    window.sendEvent(key(48, "\t"))
    window.sendEvent(key(48, "\t"))
    window.sendEvent(key(12, "q"))
    _ = window.makeFirstResponder(input)
    try check(!input.acceptsFirstResponder && window.firstResponder !== input, "covered draft accepted keyboard focus")
    try check(input.string == draft && input.selectedRange() == selection, "login keys reached the draft")
    try await client.pressSetting("取消")
    try check(window.firstResponder === input && input.string == draft && input.selectedRange() == selection,
              "closing login lost the draft or the original focus")
    return [action]
}

extension ProjectDriver {
    func pinWelcome() async throws -> [String] {
        try await session.select(nil)
        try await session.focus(true)
        try await wait { models.directory != nil && models.selected?.effort == "high" && editor.modelReady }
        func openAccounts() async throws {
            body.sidebar.onAccount?()
            try client.enableSettingsAccess()
            try await client.pressSetting("固定此账号", activate: false)
        }
        func pin(_ account: String, provider: String) async throws -> String {
            try await client.pressSetting("固定此账号")
            try await client.pressSetting("取消", activate: false)
            try tap(36)
            try await wait {
                guard let host = body.settingsPanel?.card.subviews.last else { return false }
                body.layoutSubtreeIfNeeded()
                return panelControl(in: host, named: "恢复自动", enabled: true) != nil ||
                    panelControl(in: host, named: "重新读取") != nil
            }
            guard let id = session.selection, let link = session.connection else {
                throw InspectionFailure("missing claimed session")
            }
            let state = try await link.providers(id)
            try check(state.account == account && session.active == nil && state.provider == provider,
                      "unexpected pin: \(state.provider ?? "-") / \(state.account ?? "-")")
            try tap(53)
            try await wait { body.settingsPanel == nil && models.directory != nil && editor.modelReady }
            return id
        }
        try await pick("k3.2-flash")
        func choose(_ scope: QuickPicker.Scope, _ model: String) async throws {
            body.completions.pickModel(scope, query: model)
            try await wait { body.quickPicker?.highlighted?.model == model }
            try tap(36)
        }
        try await choose(.task, "gpt-5.4-mini")
        try await choose(.turn, "gpt-4.1-nano")
        let temporary = models.once
        try check(models.taskModel == "gpt-5.4-mini" && temporary?.model == "gpt-4.1-nano", "missing draft choices")
        try await openAccounts()
        let other = try await pin("gamma", provider: "kimi-code")
        try check(models.sessionModel == "k3.2-flash", "pin changed the selected provider")
        try check(models.taskModel == "gpt-5.4-mini", "pin lost the draft task model")
        try check(models.once == temporary, "pin lost the one-turn override")
        try await session.select(nil)
        try await wait { models.directory != nil && editor.modelReady }
        try check(models.once == nil && models.taskModel == nil && models.initial == nil,
                  "new conversation inherited draft choices")
        body.completions.pickModel(.session, query: "@reviewer")
        try await wait { body.quickPicker?.highlighted?.role?.id == "reviewer" }
        try tap(36)
        try await pick("gpt-5.4-mini", direction: 124, confirm: false)
        guard let choice = models.initial, choice.role == "reviewer", choice.effort == "xhigh" else {
            throw InspectionFailure("missing role before pinning")
        }
        let draft = "选择账号前的草稿", range = NSRange(location: 2, length: 2)
        type(draft)
        input.setSelectedRange(range)
        try await openAccounts()
        try tap(125)
        try await client.pressSetting("固定此账号")
        try await client.pressSetting("取消")
        try await client.pressSetting("固定此账号", activate: false)
        try check(session.selection == nil && models.initial == choice, "pin preview committed a choice")
        let id = try await pin("beta", provider: "openai")
        try check(id != other, "pin reused the previous conversation")
        try check(input.string == draft && input.selectedRange() == range, "pin lost the draft")
        body.completions.pickModel(.session, query: "@")
        try await wait { body.quickPicker?.page != nil }
        let marks = body.quickPicker?.results.cells.filter { $0.rootView.current }.map { $0.rootView.entry.id }
        try check(marks == ["@reviewer"] && models.selected?.effort == choice.effort &&
                  models.sessionModel == choice.model, "pin reset \(marks ?? []) \(models.selected?.effort ?? "none")")
        return [id]
    }
}
