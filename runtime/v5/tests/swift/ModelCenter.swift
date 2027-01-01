import Foundation
import OmpClient

extension Desktop {
    static func modelCenter(_ root: URL) async throws {
        let client = try await Connection.open(root: root)
        defer { client.close() }
        do {
            let page = try await client.browseModels("a", provider: "two", query: "同名", role: "slow", kind: "chat", preset: "Work")
            guard let model = page.items.first, let role = page.roles.first, let dot = page.points.first,
                  model.id == "two/beta", model.tools == true, model.vision == false, model.maximum == 2048,
                  model.clamped == ["high": "low"], model.input == ["text"], model.cost?.cacheRead == 0, model.cost?.cacheWrite == nil,
                  model.accepted == ["slow"], model.providerTitle == "第二个供应商",
                  model.providerPattern == "two/*", page.deletable == ["Work"],
                  page.detail?.id == "Work", page.detail?.available == true, page.detail?.effort == "high",
                  page.detail?.roles.first?.id == role.id, page.detail?.roles.first?.effort == role.effort,
                  page.fallbackEnabled == true, model.fallbacks == [.init("one/alpha", effort: "low")],
                  page.chains.first?.owner == .init(.model, model.id), page.chains.first?.targets == model.fallbacks,
                  model.cost?.input == 1.25, model.speed == 36, model.intelligence == 47, page.writable,
                  role.id == "slow", role.cycle == 2, role.effort == "low", role.section == .chat, role.custom == nil,
                  page.roles.last?.custom == true, page.detail?.roles.last?.custom == true,
                  page.kinds == ["chat"], page.active == page.presets.first, !role.automatic,
                  role.selector == model.selector, dot.routes == [model.selector], dot.price == 3.5
            else { throw Failure.unexpected }
            let changes: [ModelChange] = [
                .assign(role.id, model: model.id, effort: role.effort), .assign("slow"),
                .order(["default", "slow"]), .fallback(.init(.model, model.id), targets: [.init("one/alpha", effort: "low")]),
                .fallback(.init(.model, model.id), targets: []), .policy(false), .policy(true),
                .fallback(.init(.provider, "two"), targets: [.init("one/alpha")]),
                .fallback(.init(.role, "slow"), targets: [.init("one/alpha"), .init("one/alpha", effort: "low")]),
                .save("Work"), .save("Work", overwrite: true), .use("Work"), .use(nil), .delete("Work")
            ]
            for (i, change) in changes.enumerated() {
                let scope: ModelScope? = i == 0 ? .desktop : i == 1 ? .session : nil
                let applied = try await client.configureModels(change, conversation: "a", revision: page.revision,
                                                               confirm: i != 0, scope: scope)
                guard applied.applied == (i != 0) else { throw Failure.unexpected }
            }
            let next = try await client.cycleModel(.backward, conversation: "a")
            try emit(["selected": next.model, "revision": page.revision, "compact": model.compact as Any])
        } catch ClientError.incompatible {
            do { _ = try await client.cycleModel(.forward, conversation: "a"); throw Failure.unexpected }
            catch ClientError.incompatible {}
            do {
                _ = try await client.configureModels(.use(nil), conversation: "a", revision: String(repeating: "0", count: 64), confirm: true)
                throw Failure.unexpected
            } catch ClientError.incompatible {}
            try emit(["unavailable": true])
        } catch ClientError.invalidFrame { try emit(["rejected": !client.connected]) }
    }
}
