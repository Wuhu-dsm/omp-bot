import SwiftUI
import OmpClient

extension ProviderLogin {
    @ViewBuilder func authorization(_ method: LoginDirectory.Method) -> some View {
        VStack(spacing: 9) {
            if flow.page == .connected {
                VStack(spacing: 8) {
                    NianGaoSymbol(.tick, look, size: 19)
                        .foregroundStyle(Color(nsColor: palette.primaryForeground))
                        .frame(width: 29, height: 29)
                        .background(Color(nsColor: palette.success), in: Circle())
                    Text(method.usesSDKLogin ? "已连接" : "已连接示例账号").font(.desktop(.title, size: 17))
                    Text(method.usesSDKLogin ? method.name : flow.alias + " · " + method.provider)
                        .font(.desktop(.label)).foregroundStyle(secondary)
                }.padding(.vertical, 17)
                loginButton("完成", action: flow.proceed).disabled(!flow.canContinue)
            } else if let reason = flow.restriction {
                unavailable(method, reason: reason)
                loginButton("返回登录方式", kind: .secondary, action: flow.back)
            } else if method.usesSDKLogin {
                challenge(method)
                loginButton("取消", kind: .secondary, action: flow.close)
            } else {
                approvedAccounts(method)
                loginButton("连接示例账号", action: flow.proceed).disabled(!flow.canContinue)
                loginButton("取消", kind: .secondary, action: flow.close)
            }
        }
        .padding(.top, 9).multilineTextAlignment(.center)
    }

    private func unavailable(_ method: LoginDirectory.Method, reason: String) -> some View {
        VStack(spacing: 12) {
            Label("暂时无法登录", systemImage: "lock").font(.desktop(.title))
            Text(reason).foregroundStyle(secondary)
            VStack(alignment: .leading, spacing: 10) {
                LabeledContent("登录方式", value: method.kindTitle)
                LabeledContent("凭据归属", value: method.provider)
                ForEach(method.accounts) { account in
                    Divider()
                    LabeledContent(account.id, value: account.state == .expired ? "已过期" : account.state == .signedIn ? "已登录" : "未登录")
                }
            }
            .padding(14).background(DesktopSurface(palette: palette, role: .row, radius: 17))
            Text("没有打开网页、读取本机凭据或发起授权。").font(.desktop(.caption)).foregroundStyle(secondary)
        }
        .fixedSize(horizontal: false, vertical: true).padding(.bottom, 11)
    }

    @ViewBuilder private func challenge(_ method: LoginDirectory.Method) -> some View {
        if let input = flow.providerInput {
            ProviderReply(input: input, key: method.kind == .apiKey, look: look) { flow.answer(input, value: $0) }
                .id(input.id)
        } else if let authorization = flow.deviceAuthorization {
            VStack(spacing: 15) {
                Text(method.kind == .deviceCode ? "在授权页面输入设备码" : "在浏览器中确认登录")
                    .font(.desktop(.title, size: 17))
                if let instructions = authorization.instructions {
                    Text(instructions).font(.desktop(.code)).textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true).padding(13)
                        .background(DesktopSurface(palette: palette, role: .row, radius: 14))
                }
                waiting("等待授权")
            }.padding(.bottom, 11)
        } else {
            waiting("正在请求授权").padding(.vertical, 17)
        }
        if let error = flow.error {
            Label(error, systemImage: "exclamationmark.triangle")
                .font(.desktop(.caption)).foregroundStyle(Color(nsColor: palette.warning))
                .fixedSize(horizontal: false, vertical: true)
        }
        if flow.deviceAuthorization != nil {
            loginButton("重新打开授权页", kind: flow.providerInput == nil ? .primary : .secondary,
                        action: flow.openAuthorizationPage)
        }
    }

    private func waiting(_ message: String) -> some View {
        HStack(spacing: 6) {
            ProgressView().controlSize(.small)
            Text(message).font(.desktop(.label)).foregroundStyle(secondary)
        }
    }

    private func approvedAccounts(_ method: LoginDirectory.Method) -> some View {
        VStack(spacing: 12) {
            Text("选择获准账号").font(.desktop(.title))
            Picker("选择获准账号", selection: $flow.alias) {
                ForEach(flow.allowed) { account in Text(account.id).tag(account.id) }
            }.buttonPointer().labelsHidden().accessibilityLabel("选择获准账号").disabled(flow.busy)
            let models = (flow.catalog?.items ?? []).filter { $0.provider == method.provider }
            if !models.isEmpty {
                Text("可使用的模型").font(.desktop(.title))
                VStack(spacing: 10) {
                    ForEach(models) { model in
                        LabeledContent(model.title) {
                            Text(model.selector ?? model.id).font(.desktop(.code)).foregroundStyle(secondary)
                        }
                    }
                }.padding(12).background(DesktopSurface(palette: palette, role: .row, radius: 17))
            }
            Text("仅连接已获准的示例账号。不会打开网页、显示验证码或读取真实凭据。")
                .font(.desktop(.caption)).foregroundStyle(secondary)
            if flow.busy { waiting("正在连接") }
        }.padding(.bottom, 11)
    }
}

private struct ProviderReply: View {
    let input: ProviderInput
    let key: Bool
    @ObservedObject var look: DesktopAppearance
    let answer: (String) -> Void
    private final class Draft: ObservableObject {
        @Published var value = ""
    }
    @StateObject private var draft = Draft()
    @FocusState private var focused: Bool

    private var permitted: Bool { input.allowEmpty || !draft.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        let palette = look.palette
        VStack(spacing: 18) {
            Text(input.message).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                if input.secret { Image(systemName: "key").accessibilityHidden(true) }
                Group {
                    if input.secret { SecureField(input.placeholder ?? "授权输入", text: $draft.value) }
                    else { TextField(input.placeholder ?? "授权输入", text: $draft.value) }
                }
                .textFieldStyle(.plain).multilineTextAlignment(.leading).font(.desktop(.label))
                .focused($focused).accessibilityLabel("授权输入").onSubmit(submit)
                if !draft.value.isEmpty {
                    Button("清空") { draft.value = ""; focused = true }
                        .buttonStyle(.plain).buttonPointer().foregroundStyle(Color(nsColor: palette.accent))
                }
            }
            .padding(.horizontal, 14).frame(height: 43)
            .background(DesktopSurface(palette: palette, role: .row, radius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Color(nsColor: palette.focus).opacity(focused ? 1 : 0), lineWidth: DesktopStroke.focus))
            Button(key ? "验证并连接" : "继续", action: submit)
                .buttonStyle(DesktopButtonStyle(palette: palette, motion: look.animatesControls,
                                                kind: .primary, fullWidth: true, height: 41))
                .disabled(!permitted)
        }
        .task { focused = true }
        .onDisappear { draft.value.removeAll() }
    }

    private func submit() {
        guard permitted else { return }
        let response = draft.value
        draft.value.removeAll()
        answer(response)
    }
}
