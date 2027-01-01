import SwiftUI
import OmpClient

extension LoginDirectory.Method {
    var kindTitle: String {
        switch kind {
        case .apiKey: "API 密钥"
        case .deviceCode: "设备码授权"
        case .oauthCode: "浏览器授权"
        case .custom: "专用授权"
        }
    }

    var connected: Bool { accounts.contains { $0.state == .signedIn } }

    func matches(_ text: String) -> Bool {
        !text.isEmpty && [name, id, provider, kindTitle].contains { $0.localizedCaseInsensitiveContains(text) }
    }
}

extension ProviderFlow {
    var browsingLogin: Bool { page == .directory || page == .methods }

    var visibleGroup: LoginDirectory.Group? {
        page == .directory ? groups.first { $0.id == focus } : group
    }

    // Preview the same choice that the existing directory step will select.
    func preferredMethod(in group: LoginDirectory.Group) -> LoginDirectory.Method? {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = group.methods.filter { $0.matches(term) }
        let initial = matches.isEmpty ? group.methods : matches
        return initial.first { $0.loginRestriction == nil } ?? initial.first
    }

    var visibleMethod: LoginDirectory.Method? {
        guard let group = visibleGroup else { return nil }
        if page == .directory { return preferredMethod(in: group) }
        if page == .methods { return group.methods.first { $0.id == focus } }
        return method
    }

    func filterLogin(_ text: String) {
        guard browsingLogin, loaded, !busy else { return }
        if page == .methods { back() }
        query = text
    }

    func selectGroup(_ id: String) {
        guard browsingLogin, current, !busy else { return }
        if page == .methods { back() }
        if focus == id && route != .login { proceed() }
        else { focus = id }
    }

    func selectMethod(_ id: String) {
        guard browsingLogin, current, !busy, visibleGroup?.methods.contains(where: { $0.id == id }) == true else { return }
        if page == .methods && focus == id && route != .login {
            proceed()
        } else {
            if page == .directory { proceed() }
            if page == .methods { focus = id }
        }
    }

    func confirmLogin() {
        if page == .directory { proceed() }
        if page == .methods { proceed() }
    }
}

struct ProviderLogin: View {
    @ObservedObject var flow: ProviderFlow
    @FocusState private var searching: Bool
    @Namespace private var highlight
    @Environment(\.accessibilityReduceMotion) private var reduced

    var look: DesktopAppearance { flow.context.look }
    var palette: Palette { look.palette }
    var secondary: Color { Color(nsColor: palette.muted) }
    private var motion: Bool { look.animatesControls && !reduced }
    private var selection: Animation? { motion ? DesktopMotion.selection : nil }
    private var canGoBack: Bool {
        !flow.busy && (flow.page == .authorize || (flow.browsingLogin && flow.route != .login))
    }

    var body: some View {
        GeometryReader { box in
            let width = box.size.width
            let compact = width < 590
            let navWidth: CGFloat = width < 676 ? 160 : width < 750 ? 180 : 222
            let layout = compact ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
            layout {
                navigation(compact: compact, narrow: navWidth < 200)
                    .frame(width: compact ? nil : navWidth - 1, height: compact ? 110 : nil)
                Color(nsColor: palette.line).frame(width: compact ? nil : 1, height: compact ? 1 : nil)
                loginPage(compact: compact)
                    .overlay(alignment: .topLeading) {
                        if !compact && canGoBack { backButton.padding(.top, 14).padding(.leading, 15) }
                    }
            }
            .overlay(alignment: .topTrailing) {
                Button(action: flow.close) {
                    NianGaoSymbol(.close, look, size: 17).foregroundStyle(secondary)
                }
                .buttonStyle(DesktopButtonStyle(palette: palette, motion: motion, kind: .close))
                .accessibilityLabel("关闭").help("关闭")
                .padding(.top, compact ? 16 : 14).padding(.trailing, 16)
            }
        }
        .task(id: flow.loaded && flow.page == .directory) {
            searching = flow.loaded && flow.page == .directory
        }
    }

    private var backButton: some View {
        Button(action: flow.back) {
            NianGaoSymbol(.right, look, size: 18).rotationEffect(.degrees(180))
                .frame(width: 28, height: 28)
        }.buttonStyle(DesktopPress(motion: motion, radius: 14, palette: palette))
            .accessibilityLabel("返回").help("返回")
    }

    private var search: some View {
        HStack(spacing: 7) {
            NianGaoSymbol(.fieldSearch, look, size: 16).foregroundStyle(secondary)
            TextField("搜索供应商", text: Binding(get: { flow.query }, set: flow.filterLogin))
                .textFieldStyle(.plain).font(.desktop(.label)).focused($searching)
                .accessibilityLabel("搜索供应商或登录方式")
            if !flow.query.isEmpty {
                Button {
                    flow.filterLogin("")
                    searching = true
                } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(secondary) }
                    .buttonStyle(.plain).buttonPointer().accessibilityLabel("清空搜索").help("清空搜索")
            }
        }
        .padding(.horizontal, 12).frame(height: 34)
        .background(DesktopSurface(palette: palette, role: .row, radius: 17))
        .overlay {
            if searching && palette.highContrast {
                Capsule().strokeBorder(Color(nsColor: palette.focus), lineWidth: DesktopStroke.focus)
            }
        }
        .disabled(!flow.loaded || !flow.browsingLogin)
    }

    private func navigation(compact: Bool, narrow: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !compact {
                Text("供应商登录").font(.desktop(.title, size: narrow ? 16 : 17))
                    .frame(height: 24).padding(.horizontal, 9).padding(.bottom, 17)
            }
            HStack(spacing: 5) {
                if compact && canGoBack { backButton }
                search
            }
            .padding(.leading, 3).padding(.trailing, compact ? 39 : 3).padding(.bottom, compact ? 10 : 13)
            if flow.loaded {
                ScrollViewReader { proxy in
                    let layout = compact ? AnyLayout(HStackLayout(spacing: 4)) : AnyLayout(VStackLayout(spacing: 3))
                    let selected = flow.visibleGroup?.id
                    ScrollView(compact ? .horizontal : .vertical, showsIndicators: false) {
                        layout {
                            ForEach(flow.groups) { group in
                                providerRow(group, selected: group.id == selected, compact: compact, narrow: narrow)
                                    .id(group.id)
                            }
                        }.animation(selection, value: selected)
                    }
                    .disabled(!flow.browsingLogin)
                    .id(compact)
                    .task(id: selected) {
                        if let selected { withAnimation(selection) { proxy.scrollTo(selected) } }
                    }
                }
            } else { Spacer() }
        }
        .padding(.top, compact ? 13 : 20).padding(.bottom, 13)
        .padding(.leading, compact ? 12 : narrow ? 10 : 14)
        .padding(.trailing, compact ? 12 : narrow ? 10 : 12)
    }

    private var online: some View {
        Circle().fill(Color(nsColor: palette.success)).frame(width: 7, height: 7)
    }

    private func providerRow(_ group: LoginDirectory.Group, selected: Bool, compact: Bool, narrow: Bool) -> some View {
        let signedIn = group.methods.contains(where: \.connected)
        return Button { flow.selectGroup(group.id) } label: {
            HStack(spacing: compact ? 5 : narrow ? 8 : 11) {
                if let method = group.methods.first {
                    ProviderMark(id: method.provider, size: 18, look: look, mark: method.mark)
                        .accessibilityHidden(true)
                }
                Text(group.title).lineLimit(1).truncationMode(.tail).font(.desktop(.label, size: narrow ? 13 : 13.5))
                if !compact { Spacer(minLength: 0) }
                if signedIn { online }
            }
            .padding(.horizontal, narrow ? 9 : 11)
            .frame(maxWidth: compact ? nil : .infinity, alignment: .leading).frame(height: 40)
            .background {
                if selected {
                    DesktopSurface(palette: palette, role: .tile, radius: 12)
                        .matchedGeometryEffect(id: "provider", in: highlight)
                }
            }
        }
        .buttonStyle(DesktopPress(motion: motion, palette: palette))
        .accessibilityLabel(group.label)
        .accessibilityValue(signedIn ? "已有连接" : "")
        .accessibilityAddTraits(selected ? .isSelected : []).help(group.label)
    }

    private func loginPage(compact: Bool) -> some View {
        GeometryReader { box in
            let short = box.size.height < 485
            ScrollViewReader { proxy in
                ScrollView {
                    loginContent(short: short)
                        .frame(maxWidth: 365)
                        .padding(.horizontal, compact ? 20 : 24)
                        .padding(.vertical, compact ? 19 : 30)
                        .frame(maxWidth: .infinity, minHeight: box.size.height)
                }
                .id(flow.browsingLogin)
                .task(id: flow.visibleMethod?.id) {
                    if flow.browsingLogin, let id = flow.visibleMethod?.id {
                        withAnimation(selection) { proxy.scrollTo(id) }
                    }
                }
            }
            .id(flow.visibleGroup?.id)
            .transition(.opacity)
            .animation(motion ? .easeOut(duration: 0.22) : nil, value: flow.visibleGroup?.id)
        }
    }

    private func loginContent(short: Bool) -> some View {
        VStack(spacing: 0) {
            if !flow.loaded {
                if let error = flow.error {
                    Label(error, systemImage: "exclamationmark.triangle").padding(.bottom, 20)
                    loginButton("重新读取") { Task { await flow.open() } }
                } else { ProgressView("正在读取供应商…").controlSize(.small) }
            } else if let group = flow.visibleGroup, let method = flow.visibleMethod {
                identity(group, method: method, short: short)
                if flow.browsingLogin {
                    methods(group, selected: method, short: short)
                } else {
                    authorization(method)
                }
            } else {
                ProviderNotice(title: "没有找到供应商", detail: "试试其他名称", symbol: "magnifyingglass", secondary: secondary)
            }
        }
    }

    private func identity(_ group: LoginDirectory.Group, method: LoginDirectory.Method, short: Bool) -> some View {
        VStack(spacing: 11) {
            ProviderMark(id: method.provider, size: short ? 39 : 48, look: look, mark: method.mark)
                .accessibilityHidden(true)
            Text(group.title).font(.desktop(.panelTitle, size: 21)).tracking(-0.4)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }.padding(.vertical, 8)
    }

    private func methods(_ group: LoginDirectory.Group, selected: LoginDirectory.Method, short: Bool) -> some View {
        VStack(spacing: 0) {
            if selected.connected {
                HStack(spacing: 6) { online; Text("已有连接") }
                    .font(.desktop(.caption)).foregroundStyle(secondary)
            } else if selected.accounts.contains(where: { $0.state == .expired }) {
                Text("授权已过期").font(.desktop(.caption)).foregroundStyle(Color(nsColor: palette.warning))
            } else if flow.accounts.contains(where: { $0.login == nil && $0.owner.id == selected.provider }) {
                Text("已预置 · 未登录订阅").font(.desktop(.caption)).foregroundStyle(secondary)
            }
            VStack(spacing: 5) {
                ForEach(group.methods) { method in
                    methodRow(method, selected: selected.id == method.id, short: short).id(method.id)
                }
            }
            .padding(.top, short ? 14 : 25).padding(.bottom, short ? 14 : 20)
            .animation(selection, value: selected.id)
            loginButton(actionTitle(selected), action: flow.confirmLogin).disabled(!flow.canContinue)
            if selected.browser && selected.loginRestriction == nil && flow.editable {
                Text("将在默认浏览器中打开授权页").font(.desktop(.micro, size: 11.5))
                    .foregroundStyle(secondary).padding(.top, 12)
            }
        }
    }

    private func actionTitle(_ method: LoginDirectory.Method) -> String {
        guard flow.editable, method.loginRestriction == nil else { return "查看详情" }
        guard method.usesSDKLogin else { return "选择获准账号" }
        switch method.kind {
        case .apiKey: return "输入 API 密钥"
        case .deviceCode: return "获取设备码"
        case .oauthCode: return method.connected ? "在浏览器中重新登录" : "在浏览器中登录"
        case .custom: return "继续登录"
        }
    }

    private func methodRow(_ method: LoginDirectory.Method, selected: Bool, short: Bool) -> some View {
        Button { flow.selectMethod(method.id) } label: {
            HStack(spacing: 13) {
                Group {
                    switch method.kind {
                    case .deviceCode: NianGaoSymbol(.desktop, look, size: 19)
                    case .oauthCode: Image(systemName: "globe")
                    case .apiKey: Image(systemName: "key")
                    case .custom: NianGaoSymbol(.shield, look, size: 19)
                    }
                }
                .frame(width: 19, height: 19).foregroundStyle(secondary).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(method.kindTitle).font(.desktop(.bodyStrong)).frame(minHeight: 20)
                    Text(method.name).font(.desktop(.caption)).foregroundStyle(secondary)
                        .fixedSize(horizontal: false, vertical: true).frame(minHeight: 17)
                }.frame(maxWidth: .infinity, alignment: .leading)
                NianGaoSymbol(.tick, look, size: 12)
                    .foregroundStyle(Color(nsColor: palette.primaryForeground))
                    .frame(width: 17, height: 17).background(accent, in: Circle()).opacity(selected ? 1 : 0)
            }
            .padding(.horizontal, 14).padding(.vertical, short ? 9 : 11)
            .background {
                if selected {
                    DesktopSurface(palette: palette, role: .row, radius: 17)
                        .matchedGeometryEffect(id: "method", in: highlight)
                }
            }
        }
        .buttonStyle(DesktopPress(motion: motion, radius: 17, palette: palette))
        .accessibilityLabel(method.name + " · " + method.kindTitle)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var accent: Color { Color(nsColor: palette.accent) }

    func loginButton(_ title: String, kind: DesktopButtonStyle.Kind = .primary,
                     action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(DesktopButtonStyle(palette: palette, motion: motion, kind: kind, fullWidth: true, height: 41))
    }
}

struct ProviderNotice: View {
    let title, detail, symbol: String
    let secondary: Color
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 32)).foregroundStyle(secondary)
            Text(title).font(.desktop(.title))
            Text(detail).font(.desktop(.caption)).foregroundStyle(secondary)
                .fixedSize(horizontal: false, vertical: true)
        }.multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.vertical, 40)
    }
}
