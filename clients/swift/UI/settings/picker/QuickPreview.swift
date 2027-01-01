import SwiftUI
import OmpClient

struct ProviderRail: View {
    let look: DesktopAppearance
    let providers: [String]
    let names: [String: String]
    let selected: String?
    let pick: (String?) -> Void
    @Namespace private var selection

    var body: some View {
        let p = look.palette
        ScrollViewReader { reader in
            ScrollView(.vertical, showsIndicators: false) {
                VStack(spacing: 7) {
                    ForEach([nil] + providers.map(Optional.some), id: \.self) { id in
                        let title = id.map { names[$0] ?? $0 } ?? "全部供应商"
                        Button { pick(id == selected ? nil : id) } label: {
                            Group {
                                if let id {
                                    ProviderMark(id: id, size: 19, look: look)
                                } else {
                                    Image(systemName: "square.grid.2x2")
                                        .font(.desktop(.body, size: 15))
                                }
                            }
                            .frame(width: 37, height: 37)
                            .background {
                                if selected == id {
                                    Circle().fill(Color(nsColor: p.tile))
                                        .overlay(Circle().strokeBorder(Color(nsColor: p.line)))
                                        .matchedGeometryEffect(id: "selection", in: selection)
                                }
                            }
                        }
                        .accessibilityLabel(title)
                        .accessibilityValue(id == selected ? "已选" : "未选")
                        .accessibilityAddTraits(id == selected ? .isSelected : [])
                        .help(title)
                        .id(id ?? "")
                    }
                }
                .padding(.vertical, 2)
                .animation(look.animatesControls ? DesktopMotion.selection : nil, value: selected)
            }
            .hubObserve(selected) { next in reader.scrollTo(next ?? "") }
        }
        .buttonStyle(DesktopPress(motion: look.animatesControls, radius: 19, palette: p))
        .foregroundStyle(Color(nsColor: p.ink))
        .padding(.trailing, 8)
        .overlay(alignment: .trailing) { Color(nsColor: p.line).frame(width: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("供应商筛选")
    }
}

/// One column inside the picker. A missing score never hides the real model
/// name, provider, context window, or price supplied by the catalog.
struct QuickPreview: View {
    let look: DesktopAppearance
    let page: ModelCenter?
    let entry: QuickEntry?
    let selectors: Set<String>
    let visible: Set<String>
    let select: (String) -> Void

    private var p: Palette { look.palette }

    var body: some View {
        GeometryReader { box in
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    if let page, !page.points.isEmpty, box.size.height >= 230 {
                        ModelFrontier(page: page, selected: entry?.selector, palette: p, compact: true,
                                      selectors: selectors, visible: visible, motion: look.animatesControls, onSelect: select)
                            .frame(height: box.size.width < 175 ? 106 : 129)
                            .padding(.bottom, 17)
                        Rectangle().fill(Color(nsColor: p.line)).frame(height: 1)
                    }
                    if let entry, let model = entry.option {
                        HStack(spacing: 9) {
                            if box.size.width >= 175 {
                                ProviderMark(id: model.provider, size: 22, look: look)
                            }
                            VStack(alignment: .leading, spacing: 3) {
                                Text(model.title).font(.desktop(.labelStrong))
                                Text(ModelRoleName.provider(model.provider, displayName: entry.info?.providerTitle))
                                    .foregroundStyle(Color(nsColor: p.secondary))
                                    .font(.desktop(.micro, size: 11.5))
                            }
                            .lineLimit(1).truncationMode(.middle)
                        }
                        .help(entry.selector)
                        .padding(.top, 15)
                        .padding(.bottom, 11)
                        fact("上下文", model.context > 0 ? ContextMap.short(model.context) : "暂无")
                            .help(model.context.formatted())
                        fact("输入 · 输出", entry.info?.priceLabel ?? "暂无")
                        if entry.overCapacity {
                            Text("下次请求前将压缩上下文")
                                .font(.desktop(.micro))
                                .foregroundStyle(Color(nsColor: p.warning))
                                .padding(.top, 6)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 7)
                .padding(.leading, 14)
                .padding(.trailing, 7)
            }
        }
        .foregroundStyle(Color(nsColor: p.ink))
        .overlay(alignment: .leading) { Color(nsColor: p.line).frame(width: 1) }
    }

    private func fact(_ name: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(name).foregroundStyle(Color(nsColor: p.secondary)).fixedSize()
            Spacer(minLength: 0)
            Text(value).monospacedDigit().multilineTextAlignment(.trailing)
        }
        .font(.desktop(.caption))
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
