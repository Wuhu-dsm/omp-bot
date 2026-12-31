import Foundation
import OmpClient

extension Desktop {
    private static func results(_ values: DesktopOptions) -> [String: Any] {
        let c = values.controls, t = values.theme
        let flags: [Set<DesktopModifier>] = [[], [.command], [.shift], [.control], [.option]]
        let keys = flags.map { c.returnAction($0, marked: false, repeating: false).rawValue }
        return [
            "mode": t.mode.rawValue, "motion": t.motion, "transparency": t.reduceTransparency,
            "lightUsesDark": t.resolved(systemDark: false).dark,
            "darkUsesDark": t.resolved(systemDark: true).dark,
            "size": c.size, "font": c.font.rawValue, "context": c.showContext, "memory": c.showMemory,
            "returns": keys, "ime": c.returnAction([], marked: true, repeating: false).rawValue,
            "repeatKey": c.returnAction([.command], marked: false, repeating: true).rawValue
        ]
    }

    static func localPreferences(_ root: URL, _ action: String) throws {
        let store = DesktopDefaults(root: root), url = root.appendingPathComponent("desktop.plist")
        if action == "preferences-protected" {
            do {
                let draft = try store.editPreferences()
                draft.preview.controls.showMemory = false
                try draft.apply()
                try emit(["blocked": false])
            } catch { try emit(["blocked": true]) }
            return
        }
        if action == "preferences-reopen" {
            let draft = try store.editPreferences()
            let saved = results(draft.current)
            draft.preview.reset(.font)
            draft.preview.reset(.memory)
            let partial = results(draft.preview)
            DesktopOptions.Field.allCases.forEach { draft.preview.reset($0) }
            try draft.apply()
            try emit(["saved": saved, "partial": partial, "reset": results(draft.current),
                      "other": store.string(forKey: "other") ?? ""])
            return
        }
        let legacy: [String: Any] = ["dark": false, "scenery": true, "motion": true,
                                     "reduceTransparency": false, "lightScene": "farm", "darkScene": "unity"]
        store.set(try JSONSerialization.data(withJSONObject: legacy), forKey: DesktopTheme.preferenceKey)
        let before = try Data(contentsOf: url)
        let draft = try store.editPreferences()
        let old = try DesktopDefaults(root: root).editPreferences()
        let original = results(draft.current)
        draft.preview.theme.mode = .dark
        let dark = results(draft.preview)
        draft.preview.theme.mode = .system
        draft.preview.theme.reduceTransparency = true
        draft.preview.theme.motion = false
        draft.preview.controls.sendKey = .commandEnter
        draft.preview.controls.font = .ioskeleyMono
        draft.preview.controls.size = 19
        draft.preview.controls.showContext = false
        draft.preview.controls.showMemory = false
        let changed = draft.preview
        let noPublish = try Data(contentsOf: url) == before && draft.current == old.current
        draft.cancel()
        let cancelled = try Data(contentsOf: url) == before && draft.preview == old.current
        var rejected: [Int] = []
        for invalid in [12, 20] {
            draft.preview.controls.size = invalid
            do { try draft.apply() } catch ClientError.invalidFrame { rejected.append(invalid) }
        }
        draft.preview = changed
        DesktopDefaults(root: root).set("keep", forKey: "other")
        try draft.apply()
        old.preview.controls.font = .geist
        var stale = false
        do { try old.apply() } catch ClientError.staleSelection { stale = true }
        guard let encoded = DesktopDefaults(root: root).data(forKey: DesktopTheme.preferenceKey),
              let stored = try JSONSerialization.jsonObject(with: encoded) as? [String: Any] else { throw Failure.unexpected }
        let obsolete = ["scenery", "lightScene", "darkScene"].contains { stored[$0] != nil }
        try emit(["obsolete": obsolete, "original": original, "forcedDark": dark, "changed": results(changed),
                  "preview": noPublish, "cancel": cancelled, "bounds": rejected, "stale": stale])
    }

    static func delayedShortcut(_ root: URL) async throws {
        let client = try await Connection.open(root: root)
        defer { client.close() }
        do {
            let current = try await client.desktopShortcuts([.models: "super+j"])
            let recorder = ShortcutRecorder(client, current: current)
            let restore = Task { try await recorder.restore() }
            try await until { recorder.validating }
            var writes = 0, busy = false
            do { try recorder.apply { _ in writes += 1 } }
            catch ClientError.busy { busy = true }
            recorder.cancel()
            let accepted = try await restore.value
            try emit(["writes": writes, "busy": busy, "accepted": accepted,
                      "pending": recorder.validating, "key": recorder.preview[.models].id])
        } catch ClientError.incompatible { try emit(["unsupported": true]) }
        catch ClientError.invalidFrame { try emit(["invalid": true]) }
    }

    static func nativeShortcuts(_ root: URL, _ action: String) async throws {
        let client = try await Connection.open(root: root)
        defer { client.close() }
        let draft = try DesktopDefaults(root: root).editPreferences()
        let shortcuts = draft.current.controls.shortcuts
        let current = try await client.desktopShortcuts(shortcuts?.overrides ?? [:])
        let recorder = ShortcutRecorder(client, current: current)
        func save(_ values: DesktopShortcuts) throws {
            draft.preview.controls.shortcuts = values
            try draft.apply()
        }
        func dispatch(_ keys: DesktopShortcuts, _ letter: String, marked: Bool = false,
                      repeating: Bool = false, modal: Bool = false) -> String {
            keys.action(key: letter, modifiers: [.shift, .command], marked: marked, repeating: repeating,
                        modal: modal)?.rawValue ?? ""
        }
        func modified(_ keys: DesktopShortcuts) -> [String] { keys.modified.map(\.rawValue) }
        if action == "shortcuts-reopen" {
            let initial = dispatch(current, "j")
            try await recorder.restore(.models)
            let remaining = modified(recorder.preview)
            try recorder.apply(save)
            let single = dispatch(recorder.current, "m")
            try await recorder.restore()
            try recorder.apply(save)
            try emit(["saved": initial, "modified": modified(current), "single": single,
                      "remaining": remaining, "reset": modified(recorder.current),
                      "usage": dispatch(recorder.current, "u")])
            return
        }
        if action == "shortcuts-read" {
            try emit(["modified": modified(current), "models": dispatch(current, "m"),
                      "usage": dispatch(current, "u")])
            return
        }
        let defaults = DesktopAction.allCases.map { current[$0].id }
        recorder.begin(.models)
        let protected = try await [
            recorder.record(key: "j", modifiers: []),
            recorder.record(key: "j", modifiers: [.command], marked: true),
            recorder.record(key: "j", modifiers: [.command], repeating: true)
        ]
        guard try await recorder.record(key: "u", modifiers: [.shift, .command]) else { throw Failure.unexpected }
        let conflicts = recorder.preview.conflicts(.models).map(\.rawValue)
        var rejected = 0
        do { try recorder.apply(save) } catch ClientError.invalidFrame { rejected += 1 }
        recorder.begin(.models)
        try await recorder.record(key: "q", modifiers: [.command])
        do { try recorder.apply(save) } catch ClientError.invalidFrame { rejected += 1 }
        recorder.cancel()
        let cancelled = recorder.preview == current && recorder.current == current
        recorder.begin(.models)
        try await recorder.record(key: "j", modifiers: [.command, .shift])
        recorder.begin(.usage)
        try await recorder.record(key: "i", modifiers: [.shift, .command])
        let before = [dispatch(recorder.current, "j"), dispatch(recorder.current, "m")]
        try recorder.apply(save)
        let active = recorder.current
        try emit(["defaults": defaults, "protected": protected, "conflicts": conflicts, "rejected": rejected,
                  "cancelled": cancelled, "before": before,
                  "after": [dispatch(active, "j"), dispatch(active, "m"), dispatch(active, "i"),
                            dispatch(active, "j", marked: true), dispatch(active, "j", repeating: true),
                            dispatch(active, "j", modal: true)], "modified": modified(active)])
    }
}

extension Desktop {
    static func settingsPages(_ root: URL) async throws {
        let client = try await Connection.open(root: root)
        defer { client.close() }
        let browser = SettingsBrowser(client)
        do {
            try await browser.open()
            guard let saved = browser.current, saved.items.count == 65 else { throw Failure.unexpected }
            let old = Task { try await browser.search("old") }
            try await until { browser.query == "old" }
            try await browser.search("temperature")
            var ignored = false
            do { try await old.value } catch ClientError.staleSelection { ignored = true }
            let found = browser.matches?.map(\.id) ?? []
            let changes = [SettingEdit("temperature", value: .number(0.7)), SettingEdit("includeModelInPrompt", value: .flag(false))]
            try await browser.review(changes)
            guard browser.canApply, browser.edits == changes,
                  browser.preview?.items[0].effective == .number(0.7),
                  browser.current?.items[0].effective == .number(0.2) else { throw Failure.unexpected }
            try await browser.cancel()
            let late = Task { try await browser.review(changes) }
            try await until { browser.reviewing }
            try await browser.cancel()
            var dropped = false
            do { try await late.value } catch ClientError.staleSelection { dropped = true }
            try emit(["current": browser.current?.items.count ?? -1, "pending": browser.canApply,
                      "ignored": ignored, "dropped": dropped, "matches": found,
                      "original": saved.items == browser.current?.items && browser.preview == nil])
        } catch ClientError.invalidFrame {
            try emit(["invalid": true, "ready": browser.canApply, "preview": browser.preview != nil])
        }
    }

    static func settingBatch(_ root: URL, _ action: String) async throws {
        let client = try await Connection.open(root: root)
        defer { client.close() }
        let browser = SettingsBrowser(client)
        let target = "providers.autoThinkingMaxEffort"
        let changes = [SettingEdit(target, value: .option("max")),
                       SettingEdit("defaultThinkingLevel", value: .option("auto")),
                       SettingEdit("temperature", value: .number(0.7)),
                       SettingEdit("tools.approval", value: .option("deny"), tool: "read")]
        try await browser.open()
        guard let saved = browser.current, saved.writable, saved.tabs.count == 10 else { throw Failure.unexpected }
        let undo = action == "preferences-undo"
        let batch = undo ? changes.map { SettingEdit($0.key, value: nil, tool: $0.tool) } : changes
        try await browser.search("自动思考上限")
        let prior = browser.matches?.contains(where: { $0.id == target }) ?? false
        try await browser.review(batch)
        guard let draft = browser.preview, browser.canApply,
              draft.visible(tab: "model").contains(where: { $0.id == target }) == !undo,
              draft.items.first(where: { $0.id == "temperature" })?.effective == .number(undo ? 0.2 : 0.7),
              draft.restrictions.first(where: { $0.tool == "grep" })?.effective == (undo ? .inherit : .deny),
              browser.current?.items == saved.items, browser.matches == nil else { throw Failure.unexpected }
        try await browser.search(target)
        let visible = browser.matches?.contains(where: { $0.id == target }) ?? false
        if action == "preferences-batch" {
            let recorder = ShortcutRecorder(client, current: try await client.desktopShortcuts())
            recorder.begin(.models)
            let picker = try await recorder.record(key: "p", modifiers: [.option])
            try await recorder.record(key: "p", modifiers: [.control])
            let conflicts = recorder.preview.conflicts(.models).map(\.rawValue)
            recorder.begin(.models)
            try await recorder.record(key: "p", modifiers: [.control, .shift])
            let reverse = recorder.preview.isReserved(.models) &&
                recorder.preview[.models] == recorder.preview.backward && !recorder.preview.canApply
            recorder.cancel()
            recorder.begin(.cycle)
            try await recorder.record(key: "j", modifiers: [.command])
            recorder.begin(.models)
            try await recorder.record(key: "p", modifiers: [.control])
            let released = recorder.preview.canApply
            try await browser.cancel()
            try emit(["count": saved.items.count, "prior": prior, "visible": visible,
                      "cancelled": !browser.canApply && browser.edits.isEmpty && browser.matches == nil &&
                          browser.current?.items == saved.items && browser.current?.revision == saved.revision,
                      "picker": picker, "conflicts": conflicts, "reverse": reverse, "released": released])
        } else {
            try await browser.apply()
            guard let fresh = browser.current else { throw Failure.unexpected }
            try emit(["prior": prior, "visible": visible, "changed": fresh.revision != saved.revision,
                      "actual": fresh.items == draft.items && fresh.restrictions == draft.restrictions,
                      "clean": !browser.canApply && browser.preview == nil && browser.matches == nil])
        }
    }
}

extension Desktop {
    static func shortcutScope(_ root: URL) async throws {
        let client = try await Connection.open(root: root)
        defer { client.close() }
        let keys = try await client.desktopShortcuts()
        let recorder = ShortcutRecorder(client, current: keys)
        let primary: [Set<DesktopModifier>] = [[.control], [.command], [.control, .command]]
        let extra: [Set<DesktopModifier>] = [[], [.shift], [.option], [.option, .shift]]
        var paste: [String] = [], writes = 0
        for modifiers in primary {
            for additional in extra {
                recorder.begin(.models)
                try await recorder.record(key: "v", modifiers: modifiers.union(additional))
                guard recorder.preview[.models].reserved, !recorder.preview.canApply else { throw Failure.unexpected }
                do { try recorder.apply { _ in writes += 1 } }
                catch ClientError.invalidFrame { paste.append(recorder.preview[.models].id) }
                recorder.cancelRecording()
                guard recorder.preview == keys, recorder.current == keys else { throw Failure.unexpected }
            }
        }
        recorder.begin(.models)
        try await recorder.record(key: "o", modifiers: [.control])
        let afterOne = recorder.preview
        recorder.begin(.usage)
        try await recorder.record(key: "o", modifiers: [.control])
        guard recorder.preview.conflicts(.usage) == [.models] else { throw Failure.unexpected }
        recorder.cancelRecording()
        guard recorder.preview == afterOne else { throw Failure.unexpected }
        recorder.begin(.usage)
        let late = Task { try await recorder.record(key: "i", modifiers: [.command]) }
        try await until { recorder.validating }
        recorder.cancelRecording()
        guard try await !late.value, recorder.preview == afterOne else { throw Failure.unexpected }
        recorder.begin(.usage)
        try await recorder.record(key: "q", modifiers: [.control])
        func route(_ source: DesktopShortcuts, approval: Bool) -> [String] {
            ["o", "q", "p"].map {
                source.action(key: $0, modifiers: [.control], marked: false, repeating: false,
                              approval: approval)?.rawValue ?? ""
            }
        }
        let before = route(recorder.current, approval: false)
        try recorder.apply { _ in writes += 1 }
        recorder.begin(.usage)
        try await recorder.record(key: "j", modifiers: [.command])
        recorder.cancel()
        guard recorder.current == recorder.preview else { throw Failure.unexpected }
        try emit(["paste": paste.sorted(), "writes": writes, "before": before,
                  "approval": route(recorder.current, approval: true),
                  "ordinary": route(recorder.current, approval: false),
                  "scope": recorder.current[.models].approvalAction?.rawValue ?? "",
                  "approve": recorder.current[.usage].approvalAction?.rawValue ?? ""])
    }
}

extension Desktop {
    static func settingLanguage(_ root: URL) async throws {
        let client = try await Connection.open(root: root)
        defer { client.close() }
        let browser = SettingsBrowser(client)
        try await browser.open()
        guard let live = browser.current else { throw Failure.unexpected }
        let rows = live.items.filter { $0.tab != "internal" }
        let editable = rows.filter(live.canEdit).map(\.id)
        let resettable = rows.filter(live.canReset).map(\.id)
        guard live.writable else {
            try emit(["writable": false, "editable": editable, "resettable": resettable,
                      "translated": rows.compactMap(\.text).count])
            return
        }
        let details: [[Any]] = try rows.map { row in
            guard let text = row.text, let tab = row.pageTitle, let group = row.groupTitle else { throw Failure.unexpected }
            let current = try JSONSerialization.jsonObject(with: JSONEncoder().encode(row.effective), options: .fragmentsAllowed)
            return [row.tab, row.id, row.group ?? "", row.visible, tab, group, text.title, text.detail,
                    row.access.rawValue, row.source.rawValue, current]
        }
        func matches(_ query: String) async throws -> [String] {
            try await browser.search(query)
            return browser.matches?.map(\.id) ?? []
        }
        let hidden = try await matches("自动思考上限")
        let fromDetail = try await matches("回复中的随机性")
        let ranked = try await matches("bust prompt caching")
        try await browser.review([SettingEdit("defaultThinkingLevel", value: .option("auto"))])
        let shown = try await matches("自动思考上限")
        guard let preview = browser.preview else { throw Failure.unexpected }
        let restored = preview.items.filter(preview.canReset).map(\.id)
        try await browser.cancel()
        guard browser.current?.items == live.items, browser.preview == nil else { throw Failure.unexpected }
        try emit(["rows": details, "writable": true, "editable": editable, "resettable": resettable,
                  "declared": SettingText.entries.values.reduce(0) { $0 + $1.count },
                  "internal": live.items.filter { $0.tab == "internal" && $0.text != nil }.map(\.id),
                  "hidden": hidden, "shown": shown, "fromDetail": fromDetail, "ranked": ranked, "restored": restored])
    }
}
