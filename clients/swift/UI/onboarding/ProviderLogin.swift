import SwiftUI
import OmpClient

extension LoginDirectory.Method {
    var kindTitle: String {
        switch kind {
        case .apiKey: "API 密钥"
        case .deviceCode: "设备码"
        case .oauthCode: "浏览器登录"
        case .custom: "专用授权"
        }
    }

    func matches(_ text: String) -> Bool {
        !text.isEmpty && [name, id, provider, kindTitle].contains { $0.localizedCaseInsensitiveContains(text) }
    }
}

extension ProviderContent {
    @ViewBuilder var loginList: some View {
        if flow.page == .directory {
            ForEach(flow.groups) { group in
                loginChoice(group.id, title: group.label, methods: group.methods)
                    .id(group.id)
            }
            if flow.groups.isEmpty {
                ProviderNotice(title: "没有匹配的供应商", detail: "检查名称，或试试搜索“设备码”。",
                                             symbol: "magnifyingglass", secondary: secondary)
            }
        } else if let group = flow.group {
            ForEach(group.methods) { method in
                loginChoice(method.id, title: method.name, methods: [method]).id(method.id)
            }
        }
    }

    private func loginChoice(_ id: String, title: String, methods: [LoginDirectory.Method]) -> some View {
        let page = flow.page
        let aliases = methods.flatMap(\.accounts)
        let signed = aliases.filter { $0.state == .signedIn }
        let local = methods.contains { $0.usesSDKLogin && $0.accounts.contains { $0.state == .signedIn } }
        let linked = signed.count > 1 ? "已登录 · \(signed.count) 个账号" : "已登录 · " + (local ? "本机账号" : signed.first?.id ?? "")
        let preset = flow.accounts.contains { row in row.login == nil && methods.contains { $0.provider == row.owner.id } }
        let state = !signed.isEmpty ? linked : aliases.contains { $0.state == .expired }
            ? "授权已过期" : preset && page == .directory ? "已预置 · 未登录订阅" : "未配置"
        return choice(title, state, owner: methods.first?.provider ?? id, mark: methods.first?.mark,
                      selected: flow.focus == id, connected: !signed.isEmpty,
                      choose: { flow.pickLoginRow(id, on: page) }) {
            HStack(spacing: 9) {
                if flow.editable && methods.contains(where: { $0.loginRestriction == nil }) {
                    Text("可添加").foregroundStyle(Color(nsColor: palette.success))
                }
                if page == .methods { Text(methods.first?.kindTitle ?? "").foregroundStyle(secondary) }
            }.font(.desktop(.caption))
        }
    }

    @ViewBuilder var authorization: some View {
        if flow.page == .connected {
            let real = flow.method?.usesSDKLogin == true
            ProviderNotice(title: real ? "已连接账号" : "已连接示例账号",
                           detail: real ? flow.method?.name ?? "" : flow.alias + " · " + (flow.method?.provider ?? ""),
                           symbol: "checkmark.circle", secondary: secondary)
        } else if let method = flow.method {
            if let reason = flow.restriction {
                HStack(alignment: .top, spacing: 11) {
                    Image(systemName: "lock").font(.system(size: 17)).foregroundStyle(secondary)
                    providerCopy("暂时无法登录", reason)
                }
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        providerCopy("登录方式", method.kindTitle)
                        providerCopy("凭据归属", method.provider)
                    }
                    ForEach(method.accounts) { account in
                        Divider()
                        HStack {
                            Text(account.id)
                            Spacer()
                            Text(account.state == .expired ? "已过期" : account.state == .signedIn ? "已登录" : "未登录")
                                .foregroundStyle(secondary)
                        }
                    }
                }.padding(14).background(DesktopSurface(palette: palette, role: .tile))
                note("没有打开网页、读取本机凭据或发起授权。")
            } else if method.usesSDKLogin {
                if let input = flow.providerInput {
                    ProviderReply(input: input, palette: palette, motion: look.animatesControls) { flow.answer(input, value: $0) }
                        .id(input.id).padding(12).background(DesktopSurface(palette: palette, role: .tile))
                    if let error = flow.error { note(error, symbol: "exclamationmark.triangle") }
                } else if let authorization = flow.deviceAuthorization {
                    providerCopy("等待浏览器授权", "在供应商页面完成授权后，返回此窗口。", role: .title)
                    if let instructions = authorization.instructions {
                        Text(instructions).font(.desktop(.code)).textSelection(.enabled)
                            .padding(12).background(DesktopSurface(palette: palette, role: .tile))
                    }
                    if let error = flow.error { note(error, symbol: "exclamationmark.triangle") }
                } else {
                    ProviderNotice(title: flow.busy ? "正在请求授权" : "通过浏览器登录", detail: method.name,
                                   symbol: "arrow.up.forward.app", secondary: secondary)
                }
            } else {
                Text("选择获准账号").font(.desktop(.title))
                Picker("选择获准账号", selection: $flow.alias) {
                    ForEach(flow.allowed) { account in Text(account.id).tag(account.id) }
                }.labelsHidden().accessibilityLabel("选择获准账号").disabled(flow.busy)
                let models = (flow.catalog?.items ?? []).filter { $0.provider == method.provider }
                if !models.isEmpty {
                    Text("可使用的模型").font(.desktop(.title))
                    VStack(spacing: 0) {
                        ForEach(models) { model in
                            HStack {
                                Text(model.title)
                                Spacer()
                                Text(model.selector ?? model.id).font(.desktop(.code))
                                    .foregroundStyle(secondary)
                            }.padding(12)
                        }
                    }.background(DesktopSurface(palette: palette, role: .tile))
                }
                note("仅连接已获准的示例账号。不会打开网页、显示验证码或读取真实凭据。")
            }
        }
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

private struct ProviderReply: View {
    let input: ProviderInput
    let palette: Palette
    let motion: Bool
    let answer: (String) -> Void
    private final class Draft: ObservableObject {
        @Published var value = ""
    }
    @StateObject private var draft = Draft()
    @FocusState private var focused: Bool

    private var permitted: Bool { input.allowEmpty || !draft.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(input.message).fixedSize(horizontal: false, vertical: true)
            Group {
                if input.secret { SecureField(input.placeholder ?? "授权输入", text: $draft.value) }
                else { TextField(input.placeholder ?? "授权输入", text: $draft.value) }
            }
            .textFieldStyle(.plain)
            .focused($focused).accessibilityLabel("授权输入")
            .padding(.horizontal, 12).frame(height: 36)
            .background(DesktopInset(palette: palette))
            .overlay(RoundedRectangle(cornerRadius: DesktopMetrics.controlRadius, style: .continuous)
                .strokeBorder(Color(nsColor: palette.focus).opacity(focused ? 1 : 0), lineWidth: DesktopStroke.focus))
            .onSubmit(submit)
            Button("继续", action: submit)
                .buttonStyle(DesktopButtonStyle(palette: palette, motion: motion, kind: .primary))
                .disabled(!permitted)
        }
        .task { focused = true }
    }

    private func submit() {
        guard permitted else { return }
        let response = draft.value
        draft.value.removeAll()
        answer(response)
    }
}
