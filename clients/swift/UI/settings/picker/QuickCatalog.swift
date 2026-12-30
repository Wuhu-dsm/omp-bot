import Foundation
import OmpClient

extension ModelMenu {
    /// Join SDK-ranked results to this conversation's authorized choices by identity.
    /// The model browser also supplies recent ordering and resolved role selectors.
    func quickItems(_ query: String, provider: String?, roles: Bool, page: ModelCenter?,
                    ranked: [String]?, reset: Bool) -> [QuickEntry] {
        if roles {
            let needle = query.dropFirst().trimmingCharacters(in: .whitespaces)
            return (page?.roles ?? []).filter { $0.cycle != nil && $0.quick != nil }
                .sorted { ($0.cycle ?? 0) < ($1.cycle ?? 0) }
                .compactMap { role in
                    guard let model = option(role.quick?.model), let selector = model.selector,
                          needle.isEmpty || role.id.localizedCaseInsensitiveContains(needle) ||
                          ModelRoleName.label(role.id).localizedCaseInsensitiveContains(needle) else { return nil }
                    return QuickEntry(model: model.id, title: selector, option: model,
                                      info: page?.items.first { $0.id == model.id }, role: role)
                }
        }
        let items = page?.items ?? []
        let recent = Set(items.prefix(page?.recent ?? 0).map(\.id))
        let ordered = ranked ?? (query.isEmpty && page != nil ? items.map(\.id) : matches(query))
        var result = ordered.compactMap { id -> QuickEntry? in
            let item = items.first { $0.id == id }
            guard let model = option(id) else { return nil }
            guard provider == nil || model.provider == provider else { return nil }
            let tags = page?.roles.filter { $0.selector == model.selector && $0.selector != nil }
                .map { ModelRoleName.label($0.id) } ?? []
            return QuickEntry(model: id, title: model.title, option: model, info: item,
                              tags: tags, recent: query.isEmpty && recent.contains(id))
        }
        let title = "恢复项目默认模型与档位"
        if reset && canReset && provider == nil && (query.isEmpty || title.localizedCaseInsensitiveContains(query)) {
            result.append(QuickEntry(model: "", title: title))
        }
        return result
    }
}
