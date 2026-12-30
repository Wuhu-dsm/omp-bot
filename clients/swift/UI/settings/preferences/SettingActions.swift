import SwiftUI
import OmpClient

extension RuntimeSettings {
    func set(_ row: SettingRow, value: PreferenceValue?) {
        guard let baseline = browser?.current?.items.first(where: { $0.id == row.id }),
              listing?.canEdit(row) == true, value != nil || row.stored else { return }
        let changes = value == nil ? baseline.stored : value != baseline.configured
        review(SettingEdit(row.id, value: value), changed: changes)
    }

    func restrict(_ row: ToolRestriction, to rule: ToolRestriction.Rule) {
        guard project, row.choices.contains(rule), listing?.restrictions.contains(row) == true,
              let baseline = browser?.current?.restrictions.first(where: { $0.tool == row.tool }) else { return }
        let value: PreferenceValue? = rule == .inherit ? nil : .option(rule.rawValue)
        review(SettingEdit("tools.approval", value: value, tool: row.tool),
               changed: rule != (baseline.restriction ?? .inherit))
    }

    private func review(_ change: SettingEdit, changed: Bool) {
        guard let browser, writable, !busy, secretTicket == nil, decision == nil else { return }
        var edits = browser.edits.filter { $0.key != change.key || $0.tool != change.tool }
        if changed { edits.append(change) }
        perform {
            do { try await browser.review(edits) }
            catch ClientError.service("read_only") where change.tool == nil && edits.count > 1 {
                // Recompute the trigger alone. Only the SDK can tell us which
                // pending controls have disappeared in the new projection.
                let trigger = changed ? [change] : []
                try await browser.review(trigger)
                try self.check()
                guard let candidate = browser.listing else { throw ClientError.readOnly }
                let visible = Set(candidate.visible().map(\.id))
                let retained = edits.filter { $0.reset == true || visible.contains($0.key) }
                guard retained.count < edits.count else {
                    try await browser.cancel()
                    throw ClientError.readOnly
                }
                if retained != trigger { try await browser.review(retained) }
                self.notice = "已取消不再适用的待修改项。"
            }
            try self.check()
            self.scheduleExpiry(browser.expires)
            self.reference = nil
        }
    }

    func apply() {
        guard canApply, decision == nil, !expired else { return }
        if let ticket = secretTicket { decision = .secret(ticket.action) }
        else if changedLocal && changedSDK { decision = .domains }
        else if changedLocal { applyDevice() }
        else { applyRuntime() }
    }

    func applyDevice() {
        guard decision == nil || decision == .domains, changedLocal, canApply, let draft else { return }
        do {
            if let recorder { try recorder.apply { _ in try draft.apply() } }
            else { try draft.apply() }
            look.refreshPreferences()
            look.endPreview(owner: owner)
            decision = nil
            if !dirty { exit() }
            else { notice = "本机偏好已保存。运行设置尚未应用。" }
        } catch {
            decision = nil
            notice = Self.explain(error)
        }
    }

    func applyRuntime(confirmed: Bool = false) {
        guard changedSDK, canApply, let browser else { return }
        if confirmed {
            guard changedPolicy && decision == .policy else { return }
        } else if decision != nil && decision != .domains { return }
        if changedPolicy && !confirmed {
            decision = .policy
            return
        }
        decision = nil
        perform {
            try await browser.apply()
            self.scheduleExpiry(nil)
            try self.check()
            self.aliases = nil
            self.reference = nil
            self.context.refresh()
            if !self.dirty { self.exit() }
            else { self.notice = "运行设置已应用。本机偏好尚未保存。" }
        }
    }

    func dismissDecision() {
        let previous = decision
        decision = nil
        if previous == .secret(.delegate) { cancelSecret() }
    }

    func readSecrets() async {
        aliases = nil
        secretNotice = nil
        guard active, project, let client, client.supportsNamedSecrets else {
            secretNotice = "当前环境没有开放命名密钥。"
            return
        }
        guard let conversation, writable, context.session.focused else {
            secretNotice = "请从当前可编辑的会话打开此页。"
            return
        }
        do {
            let list = try await client.namedSecrets(conversation)
            try check()
            guard writable, context.session.focused, section == .access, access == .secrets else { return }
            aliases = list
            if let reference {
                if !list.items.contains(where: { $0.title == reference.title && $0.delegate && $0.stored }) {
                    self.reference = nil
                }
            }
        } catch {
            reference = nil
            secretNotice = "当前会话无可用授权，或授权已变更。"
        }
    }

    var canManage: Bool {
        project && writable && context.session.focused && conversation != nil && !busy &&
            !changedSDK && !changedLocal && secretTicket == nil
    }

    func stageSecret(_ item: SecretAlias, action: SecretAction) {
        guard canManage, let client, let conversation, let aliases,
              let current = aliases.items.first(where: { $0.title == item.title }),
              action != .delegate || context.insertSecret != nil else { return }
        perform {
            let ticket = try await client.stageNamedSecret(current, conversation: conversation,
                                                           revision: aliases.revision, action: action)
            guard self.active, self.writable, self.context.session.focused,
                  self.section == .access, self.access == .secrets else {
                _ = try? await client.finishNamedSecret(ticket, confirm: false)
                throw ClientError.staleSelection
            }
            self.secretTicket = ticket
            self.scheduleExpiry(ticket.expires)
            if action == .delegate { self.decision = .secret(.delegate) }
        }
    }

    func cancelSecret() {
        guard !busy, let ticket = secretTicket, let client else { return }
        decision = nil
        secretTicket = nil
        scheduleExpiry(nil)
        perform {
            _ = try await client.finishNamedSecret(ticket, confirm: false)
            try self.check()
            await self.readSecrets()
        }
    }

    func confirmSecret() {
        guard let ticket = secretTicket, decision == .secret(ticket.action), canApply,
              let client, ticket.conversation == conversation, context.session.focused, !expired else { return }
        decision = nil
        secretTicket = nil
        scheduleExpiry(nil)
        perform {
            let result = try await client.finishNamedSecret(ticket, confirm: true)
            try self.check()
            guard self.writable, self.context.session.focused else { throw ClientError.readOnly }
            self.reference = result.reference
            if ticket.action != .delegate {
                self.context.refresh()
                try await self.browser?.open()
                try self.check()
                await self.readSecrets()
            }
            self.notice = ticket.action == .delegate ? "引用已就绪。插入后不会自动发送。" :
                ticket.action == .add ? "命名密钥已添加。" : "命名密钥已移除。"
        }
    }

    func insertSecret() {
        guard canManage, let reference, let client, let conversation, let insert = context.insertSecret else { return }
        perform {
            let current = try await client.protectedEntries(conversation)
            try self.check()
            guard self.writable, self.context.session.focused, self.section == .access, self.access == .secrets,
                  current.enabled, current.items.contains(where: { $0.title == reference.title && $0.grant == reference.grant })
            else { throw ClientError.staleSelection }
            self.exit()
            insert(reference, conversation)
        }
    }
}
