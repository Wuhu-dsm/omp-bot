import OmpClient
import SwiftUI

struct InspectorContent: View {
    let path: URL
    let branch: String
    let details: InspectorDetails
    let page: InspectorPage
    let runs: [Run]
    let current: String?
    let names: [String: String]
    let selected: String?
    let permission: ComposerPermission
    let feed: InspectorFeed
    let drill: InspectorDetailPage?
    let usage: UsageReport?
    let provider, model: String?
    let floating: Bool
    let appearance: AppearanceControls
    let navigate: (InspectorPage) -> Void
    let select: (String) -> Void
    let open: (InspectorDetailPage) -> Void
    let back: () -> Void
    let reveal: (String) -> Void
    let close, retry, forget: () -> Void

    private struct Route: Hashable {
        let session: String?
        let page: InspectorPage
        let drill: InspectorDetailPage?
    }

    @FocusState private var focusedTab: InspectorPage?
    private var folded = State(initialValue: Set<InspectorPage>())
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var showingAppearance: Bool { page == .appearance }
    private var look: DesktopAppearance { appearance.look }
    private var palette: Palette { appearance.palette }
    private var ink: Color { Color(nsColor: palette.ink) }
    private var secondary: Color { Color(nsColor: palette.highContrast ? palette.ink : palette.secondary) }
    private var motion: Bool { appearance.motion && !reduceMotion }
    private var route: Route { Route(session: selected, page: page, drill: drill) }

    var body: some View {
        GeometryReader { box in
            VStack(spacing: 0) {
                heading(InspectorGeometry(size: box.size, floating: floating, appearance: showingAppearance))
                if showingAppearance { labelBack("外观") } else { tabs }
                ZStack {
                    pageBody
                        .id(route)
                        .transition(.offset(y: 4).combined(with: .opacity))
                }
                .clipped()
                .padding(.top, 10)
                .animation(motion ? .easeOut(duration: 0.22) : nil, value: route)
            }
            .frame(width: box.size.width, height: box.size.height, alignment: .top)
            .overlay(alignment: .topTrailing) { closeButton }
        }
        .font(.desktop(.label))
        .foregroundStyle(ink)
        .tint(Color(nsColor: palette.accent))
        .environment(\.colorScheme, appearance.dark ? .dark : .light)
        .onChange(of: selected) { _ in folded.wrappedValue.removeAll() }
    }

    private var closeButton: some View {
        Button(action: close) {
            NianGaoSymbol(.close, look, size: 20)
                .foregroundStyle(secondary)
                .frame(width: 32, height: 32)
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 16, palette: palette))
        .accessibilityLabel("关闭资料").help("关闭资料")
        .padding(14)
    }

    private func heading(_ geometry: InspectorGeometry) -> some View {
        VStack(alignment: geometry.inline ? .leading : .center, spacing: 2) {
            Text("年糕").font(.desktop(.title, size: geometry.compact ? 18 : 21))
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: 4) {
                statusIcon
                Text(details.status.rawValue)
                    .font(.desktop(.body, size: geometry.compact ? 14 : 16))
            }
            .foregroundStyle(secondary)
            .id(details.status)
            .transition(.offset(y: 2).combined(with: .opacity))
            .animation(motion ? .easeOut(duration: 0.24) : nil, value: details.status)
        }
        .padding(.top, geometry.inline ? 0 : geometry.portrait.maxY + (geometry.compact ? 4 : 8))
        .padding(.leading, geometry.inline ? geometry.portrait.maxX + 18 : 0)
        .frame(maxWidth: .infinity, alignment: geometry.inline ? .leading : .center)
        .frame(height: geometry.tabTop, alignment: geometry.inline ? .center : .top)
    }

    @ViewBuilder private var statusIcon: some View {
        switch details.status {
        case .working:
            Image(systemName: "wrench.and.screwdriver").font(.system(size: 14))
                .frame(width: 16, height: 16).accessibilityHidden(true)
        case .online:
            NianGaoSymbol(.prBolt, look, size: 16).foregroundStyle(Color(nsColor: palette.success))
        case .waiting:
            NianGaoSymbol(.prShield, look, size: 16)
        case .review, .offline, .stopping:
            NianGaoSymbol(.prAlert, look, size: 16)
        }
    }

    private var tabs: some View {
        HStack(spacing: 0) {
            ForEach(InspectorPage.tabs.indices, id: \.self) { index in
                tabButton(InspectorPage.tabs[index], at: index)
            }
        }
        .background(alignment: .leading) {
            GeometryReader { box in
                let width = box.size.width / CGFloat(InspectorPage.tabs.count)
                let index = InspectorPage.tabs.firstIndex(of: page) ?? 0
                DesktopSurface(palette: palette, role: .thumb, radius: 14)
                    .desktopTrayShadow(palette: palette)
                    .frame(width: width)
                    .offset(x: width * CGFloat(index))
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
        .padding(4)
        .background(Color(nsColor: palette.track), in: Capsule())
        .padding(.horizontal, 16)
        .animation(motion ? DesktopMotion.selection : nil, value: page)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("资料页签")
    }

    @ViewBuilder private func tabIcon(_ tab: InspectorPage) -> some View {
        switch tab {
        case .activity: NianGaoSymbol(.prList, look, size: 17)
        case .approval: NianGaoSymbol(.prShield, look, size: 17)
        case .identity: Image(systemName: "touchid").font(.system(size: 16)).accessibilityHidden(true)
        case .sessions: Image(systemName: "envelope").font(.system(size: 16)).accessibilityHidden(true)
        case .appearance: NianGaoSymbol(.gear, look, size: 17)
        }
    }

    private func tabButton(_ tab: InspectorPage, at index: Int) -> some View {
        let selectedTab = tab == page
        let tabs = InspectorPage.tabs
        let separator = index > 0 && !selectedTab && tabs[index - 1] != page
        return Button { navigate(tab) } label: {
            tabIcon(tab)
                .foregroundStyle(selectedTab ? ink : secondary)
                .frame(maxWidth: .infinity).frame(height: 28)
                .overlay(alignment: .leading) {
                    if separator {
                        Rectangle().fill(Color(nsColor: palette.line))
                            .frame(width: 1, height: 16).allowsHitTesting(false)
                    }
                }
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 14, palette: palette))
        .help(tab.rawValue)
        .accessibilityLabel(tab.rawValue)
        .accessibilityAddTraits(selectedTab ? .isSelected : [])
        .focused($focusedTab, equals: tab)
        .onMoveCommand { direction in
            guard direction == .left || direction == .right else { return }
            let next = tabs[(index + tabs.count + (direction == .left ? -1 : 1)) % tabs.count]
            focusedTab = next
            navigate(next)
        }
    }

    @ViewBuilder private var section: some View {
        switch page {
        case .activity: activity
        case .approval: permissions
        case .identity: identity
        case .sessions:
            if feed.messages.isEmpty { empty(.prChat, "暂无消息") }
            else { group("本次会话") { rows(feed.messages) } }
        case .appearance: appearance
        }
    }

    @ViewBuilder private var pageBody: some View {
        if let drill, case .result(let entry) = drill, let result = feed.results[entry] {
            VStack(alignment: .leading, spacing: 8) {
                labelBack(drill.title)
                HStack {
                    Text(result.title).font(.desktop(.bodyStrong))
                        .lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 8)
                    Button { reveal(entry) } label: {
                        NianGaoSymbol(.msgReply, look, size: 16).frame(width: 30, height: 30)
                    }
                    .buttonStyle(DesktopPress(motion: motion, radius: 8, palette: palette))
                    .accessibilityLabel("在会话中定位").help("在会话中定位")
                    if !result.output.isEmpty {
                        Button {
                            NSPasteboard.general.clearContents()
                            NSPasteboard.general.setString(result.output, forType: .string)
                        } label: {
                            NianGaoSymbol(.copy, look, size: 15).frame(width: 30, height: 30)
                        }
                        .buttonStyle(DesktopPress(motion: motion, radius: 8, palette: palette))
                        .accessibilityLabel("复制工具输出").help("复制工具输出")
                    }
                }
                .padding(.horizontal, 5)
                ToolResultPreview(result: result, theme: look)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 16)
        } else {
            ScrollView {
                section
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 22)
            }
        }
    }

    @ViewBuilder private var activity: some View {
        if let drill {
            VStack(alignment: .leading, spacing: 4) {
                labelBack(drill.title)
                switch drill {
                case .tools: rows(feed.tools, showsResults: true)
                case .changes: rows(feed.changes, showsResults: true)
                case .sources: rows(feed.sources)
                case .result: empty(.activity, "暂无输出")
                }
            }
        } else if feed.tools.isEmpty && feed.sources.isEmpty && !details.failed && details.connected {
            empty(.activity, "暂无动态")
        } else if !details.connected {
            VStack(spacing: 8) {
                empty(.activity, "连接后查看动态")
                action("重新连接", .replay, retry)
            }
        } else {
            group("本次会话") {
                if !feed.changes.isEmpty {
                    detailLink(.changes, .branch, detail: "\(feed.changes.count) 次编辑")
                }
                if let file = feed.sources.first {
                    let note = feed.sources.count == 1 ? file.title : file.title + " 等 \(feed.sources.count) 项"
                    detailLink(.sources, .file, detail: note)
                }
                if let latest = feed.tools.last {
                    detailLink(.tools, .activity, detail: latest.title + " · \(feed.tools.count) 次调用")
                }
                if details.failed {
                    action("清除失败原文", .prSkip, forget)
                        .disabled(!details.canForget)
                        .accessibilityLabel("清除本次失败请求的原文")
                }
            }
        }
    }

    private var permissions: some View {
        group("本次权限") {
            row(permission.icon, details.connected ? permission.title : details.status.rawValue,
                detail: details.connected ? permission.detail : "重新连接后查看有效权限")
            if details.waiting { action("返回会话查看审批", .prShield, close) }
        }
    }

    private var identity: some View {
        group("本次会话") {
            let title = selected.flatMap { names[$0] }
            let workspace = path.lastPathComponent
            let location = [workspace, branch].filter { !$0.isEmpty }.joined(separator: " · ")
            row(title == nil ? .folder : .bubble, title ?? workspace, detail: title == nil ? branch : location)
                .help(path.path + "\n" + branch)
            if let model {
                let meter = ContextGauge(report: usage, palette: palette)
                let context = usage != nil && meter.fraction != nil ? "上下文已用 " + meter.label : "暂无上下文报告"
                infoRow(model, detail: context) {
                    if let provider { ProviderMark(id: provider, size: 18, look: look) }
                    else { NianGaoSymbol(.model, look, size: 18) }
                }
            }
        }
    }

    private func group<Content: View>(_ title: String, @ViewBuilder rows: () -> Content) -> some View {
        let open = !folded.wrappedValue.contains(page)
        return VStack(alignment: .leading, spacing: 4) {
            Button {
                if open { folded.wrappedValue.insert(page) } else { folded.wrappedValue.remove(page) }
            } label: {
                HStack {
                    Text(title).font(.desktop(.labelStrong))
                    Spacer()
                    NianGaoSymbol(.down, look, size: 17).rotationEffect(.degrees(open ? 0 : -90))
                }
                .padding(.horizontal, 1)
                .frame(height: 34)
            }
            .buttonStyle(DesktopPress(motion: motion, radius: 8, palette: palette))
            .accessibilityValue(open ? "已展开" : "已收起")
            if open { rows().transition(.offset(y: -3).combined(with: .opacity)) }
        }
        .animation(motion ? DesktopMotion.selection : nil, value: open)
    }

    private func labelBack(_ label: String) -> some View {
        Button(action: back) {
            HStack(spacing: 8) {
                NianGaoSymbol(.right, look, size: 15).rotationEffect(.degrees(180))
                Text(label).font(.desktop(.labelStrong))
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8)
            .frame(height: 36)
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 9, palette: palette))
        .accessibilityLabel("返回").help("返回")
        .padding(.horizontal, showingAppearance ? 16 : 0)
    }

    private func detailLink(_ page: InspectorDetailPage, _ icon: NianGaoIcon, detail: String) -> some View {
        Button { open(page) } label: {
            row(icon, page.title, detail: detail)
                .frame(minHeight: 71, alignment: .topLeading)
                .contentShape(Rectangle())
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 10, palette: palette))
    }

    private func rows(_ items: [InspectorFeed.Row], showsResults: Bool = false) -> some View {
        LazyVStack(spacing: 5) {
            ForEach(items) { item in
                let available = showsResults && feed.results[item.entry] != nil
                Button {
                    if available { open(.result(item.entry)) } else { reveal(item.entry) }
                } label: {
                    row(item.icon, item.title, detail: item.detail)
                        .contentShape(Rectangle())
                }
                .buttonStyle(DesktopPress(motion: motion, radius: 10, palette: palette))
                .help(available ? "查看执行详情" : "在会话中定位")
            }
        }
    }

    private func row(_ icon: NianGaoIcon, _ title: String, detail: String) -> some View {
        infoRow(title, detail: detail) { NianGaoSymbol(icon, look, size: 18) }
    }

    private func infoRow<Glyph: View>(_ title: String, detail: String, @ViewBuilder icon: () -> Glyph) -> some View {
        HStack(alignment: .top, spacing: 8) {
            icon()
                .frame(width: 40, height: 40)
                .background(DesktopSurface(palette: palette, role: .panel, radius: 10))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.desktop(.bodyStrong, size: 13.5))
                    .lineLimit(1).truncationMode(.middle)
                if !detail.isEmpty {
                    Text(detail).font(.desktop(.body, size: 13))
                        .foregroundStyle(secondary)
                        .lineLimit(2)
                }
            }
            .padding(.top, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, 8)
        .padding(.bottom, 6)
        .accessibilityElement(children: .combine)
    }

    private func empty(_ icon: NianGaoIcon, _ label: String) -> some View {
        VStack(spacing: 12) {
            NianGaoSymbol(icon, look, size: 23)
            Text(label).font(.desktop(.label))
        }
        .foregroundStyle(secondary)
        .frame(maxWidth: .infinity)
        .padding(.top, floating ? 22 : 55)
    }

    private func action(_ name: String, _ icon: NianGaoIcon, _ command: @escaping () -> Void) -> some View {
        Button(action: command) {
            HStack(spacing: 8) {
                NianGaoSymbol(icon, look, size: 16)
                Text(name)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(DesktopButtonStyle(palette: palette, motion: motion, kind: .secondary))
    }
}
