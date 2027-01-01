import SwiftUI
import OmpClient

extension RuntimeSettings {
    func set(_ row: SettingRow, value: PreferenceValue?) {
        guard let baseline = browser?.current?.items.first(where: { $0.id == row.id }),
              listing?.canEdit(row) == true, value != nil || row.stored else { return }
        let changes = value == nil ? baseline.stored : value != baseline.configured
        review(SettingEdit(row.id, value: value), changed: changes)
    }

    private func review(_ change: SettingEdit, changed: Bool) {
        guard let browser, writable, !busy, decision == nil else { return }
        var edits = browser.edits.filter { $0.key != change.key }
        if changed { edits.append(change) }
        perform {
            do { try await browser.review(edits) }
            catch ClientError.service("read_only") where edits.count > 1 {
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
        }
    }

    func apply() {
        guard canApply, decision == nil, !expired else { return }
        if changedLocal && changedSDK { decision = .domains }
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

    func applyRuntime() {
        guard changedSDK, canApply, let browser, decision == nil || decision == .domains else { return }
        decision = nil
        perform {
            try await browser.apply()
            self.scheduleExpiry(nil)
            try self.check()
            self.context.refresh()
            if !self.dirty { self.exit() }
            else { self.notice = "运行设置已应用。本机偏好尚未保存。" }
        }
    }


    func dismissDecision() {
        decision = nil
    }
}
