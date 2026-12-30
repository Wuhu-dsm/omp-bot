import Foundation
import OmpClient

extension Desktop {
    // Run against the real service without loading a window. A new consumer is
    // launched for each phase so no Swift object can retain the last selection.
    static func accountJourney(_ root: URL, _ phase: String) async throws {
        let session = DesktopSession(), conversation = "a"
        try await session.connect(root: root)
        defer { session.disconnect() }
        try await session.select(conversation)
        guard let client = session.connection else { throw Failure.missing }
        let draft = try DesktopDefaults(root: root).editPreferences()
        let keys = try await client.desktopShortcuts(draft.current.controls.shortcuts?.overrides ?? [:])
        let recorder = ShortcutRecorder(client, current: keys)
        let modifiers: Set<DesktopModifier> = [.command, .shift]
        func matches(_ keys: DesktopShortcuts, _ key: String, marked: Bool = false) -> Bool {
            keys.action(key: key, modifiers: modifiers, marked: marked, repeating: false) == .temporary
        }

        if phase == "account-start" || phase == "account-signout" {
            let setup = ProviderSetup(client)
            try await setup.open()
            guard let group = setup.directory?.groups.first(where: { $0.methods.contains { !$0.accounts.isEmpty } }),
                  let method = group.methods.first(where: { !$0.accounts.isEmpty }),
                  let account = method.accounts.first else { throw Failure.missing }
            try setup.choose(group: group.id)
            try setup.choose(method: method.id)
            if phase == "account-signout" {
                guard account.state == .signedIn, method.loginRestriction != nil else { throw Failure.unexpected }
                try await setup.confirm(.logout, account: account.id, conversation: conversation)
                try await session.refreshService()
                do {
                    _ = try await client.submit("已退出的账号", conversation: conversation, request: UUID().uuidString,
                                                version: session.snapshot.version)
                    throw Failure.unexpected
                } catch ClientError.service("not_configured") {}
                let report = try await client.dashboard()
                try emit(["state": setup.method?.accounts.first?.state.rawValue as Any, "configured": session.canSend,
                          "total": report.totalRequests, "owners": report.details?.attribution?.count as Any,
                          "models": try await client.models(conversation).items.count])
                return
            }
            guard try await client.models(conversation).items.isEmpty, account.state == .signedOut,
                  method.loginRestriction == nil else { throw Failure.unexpected }
            try await setup.confirm(.login, account: account.id, conversation: conversation)
            let catalog = try await client.models(conversation)
            guard setup.method?.accounts.first?.state == .signedIn,
                  let choice = catalog.items.first(where: { $0.id != catalog.model && $0.provider == method.provider })
            else { throw Failure.missing }
            let pin = try await client.chooseProvider(method.provider, account: account.id, model: choice.id,
                                                      conversation: conversation)
            recorder.begin(.temporary)
            guard try await recorder.record(key: "j", modifiers: modifiers),
                  !matches(recorder.current, "j"), matches(recorder.preview, "j") else { throw Failure.unexpected }
            try recorder.apply { value in
                draft.preview.controls.shortcuts = value
                try draft.apply()
            }
            try await session.refreshService()
            try emit(["account": pin.account as Any, "provider": pin.provider as Any,
                      "modified": recorder.current.modified.map(\.rawValue),
                      "model": try await client.models(conversation).model, "configured": session.canSend])
            return
        }

        let pinned = try await client.providers(conversation)
        let catalog = try await client.models(conversation)
        guard let account = pinned.account, catalog.source == "session",
              matches(keys, "j"), !matches(keys, "j", marked: true), !matches(keys, "i"),
              let other = catalog.items.first(where: { $0.id != catalog.model && $0.provider == pinned.provider })
        else { throw Failure.mismatch("saved shortcut or account") }
        // The second event is the discarded recording. It must leave a
        // normal send on the saved model, including after a cold reopen.
        let once = matches(keys, phase == "account-override" ? "j" : "i")
        let task = try await session.submit(once ? "仅本轮使用另一模型" : "继续使用会话模型",
                                            model: once ? other.id : nil)
        try await until {
            session.active?.id == task.id && session.active?.state == .completed &&
                session.snapshot.items.count == (once ? 2 : 4) && session.canSend
        }
        guard let usage = session.snapshot.usage, usage.account == account, usage.model == task.model,
              let reply = session.snapshot.items.last?.text else { throw Failure.mismatch("confirmed response") }
        let report = try await client.dashboard()
        guard let owners = report.details?.attribution, let budgets = report.details?.budgets,
              owners.allSatisfy({ $0.provider == pinned.provider && ($0.tokens ?? 0) > 0 }),
              budgets.count == 2 else { throw Failure.missing }
        var result: [String: Any] = [
            "account": account, "served": usage.model, "active": try await client.models(conversation).model,
            "reply": reply, "total": report.totalRequests,
            "actual": owners.map { [$0.account, $0.model, $0.requests, $0.tokens as Any] as [Any] },
            "spent": budgets.filter { $0.paused && $0.remaining == 0 }.map(\.model),
        ]
        if once {
            recorder.begin(.temporary)
            guard try await recorder.record(key: "i", modifiers: modifiers), matches(recorder.preview, "i")
            else { throw Failure.unexpected }
            recorder.cancel()
            let page = try await client.browseModels(conversation, provider: pinned.provider)
            guard page.writable, page.items.contains(where: { $0.id == other.id }) else { throw Failure.missing }
            let change = try await client.configureModels(.assign("reviewer", model: other.id),
                                                          conversation: conversation, revision: page.revision, confirm: false)
            result["cancelled"] = recorder.preview == keys && recorder.current == keys &&
                !change.applied && change.revision == page.revision
        } else {
            do { try await session.submit("不可超过限额"); throw Failure.unexpected }
            catch ClientError.service("quota_exceeded") { result["rejected"] = true }
        }
        try emit(result)
    }
}
