import SwiftUI
import OmpClient

extension ProviderContent {
    private var step: Int { flow.page == .intro ? 1 : flow.page == .models ? 2 : 3 }

    var steps: some View {
        HStack(spacing: 12) {
            Image(nsImage: look.trayIcon).resizable().scaledToFit().frame(width: 22, height: 22)
            ForEach(1...3, id: \.self) { index in
                let title = ["连接账号", "默认模型", "确认"][index - 1]
                if index != 1 { Capsule().fill(secondary.opacity(0.27)).frame(width: 16, height: GlassStroke.separator) }
                HStack(spacing: 6) {
                    ZStack {
                        Circle().fill(Color(nsColor: index == step ? palette.primary : palette.hover))
                        if index < step { Image(systemName: "checkmark") }
                        else { Text("\(index)") }
                    }
                    .font(.glass(.captionStrong)).frame(width: 21, height: 21)
                    .foregroundStyle(index == step ? Color(nsColor: palette.sendForeground) : secondary)
                    Text(title).font(.glass(step == index ? .labelStrong : .label))
                        .foregroundStyle(index <= step ? Color(nsColor: palette.ink) : secondary)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(index < step ? "已完成，\(title)" : "\(index)，\(title)")
                .accessibilityAddTraits(step == index ? [.isStaticText, .isSelected] : .isStaticText)
            }
            Spacer()
            Button { flow.close() } label: {
                Image(systemName: "xmark").frame(width: 28, height: 28)
            }.buttonStyle(GlassPress(motion: look.motion)).accessibilityLabel("关闭向导").help("关闭向导")
        }.padding(.horizontal, 20).padding(.vertical, 13)
    }

    @ViewBuilder var wizardBody: some View {
        switch flow.page {
        case .intro:
            introduction("连接供应商", "选择现有账号或添加账号。")
            if flow.accounts.isEmpty {
                Image(nsImage: look.cat).resizable().scaledToFit().frame(height: 90)
                    .frame(maxWidth: .infinity).accessibilityHidden(true)
            } else {
                identityList
                Text("添加账号").font(.glass(.title))
            }
            navigation("登录供应商", "\(flow.allGroups.count) 组供应商及登录方式", "key", flow.connect)
        case .models:
            introduction("选择默认模型", "用于当前会话，也可另设为桌面默认。")
            VStack(spacing: 2) {
                ForEach(flow.options) { model in
                    let selected = flow.model?.id == model.id
                    choice(model.title, model.provider + " · " + input(model) + " · \(model.context.formatted()) 上下文",
                           owner: model.provider, selected: selected, choose: { flow.selectModel(model) }) {
                        if selected { Image(systemName: "checkmark.circle.fill").foregroundStyle(accent) }
                    }.id(model.id)
                }
                if flow.options.isEmpty {
                    ProviderNotice(title: "暂时没有可用的模型", detail: "请回到上一步连接获准账号。",
                                                 symbol: "cube", secondary: secondary)
                }
            }.padding(4).background(GlassInset(palette: palette))
            if let owner = flow.provider, owner.accounts.contains(where: \.pinnable) {
                Text("当前会话账号").font(.glass(.title))
                Picker("当前会话账号", selection: $flow.wizardAccount) {
                    Text("自动选择").tag("")
                    ForEach(owner.accounts.filter(\.pinnable)) { account in
                        Text(account.id + (account.state == .available ? "" : " · 暂不可用")).tag(account.id)
                            .disabled(account.state != .available)
                    }
                    if !flow.wizardAccount.isEmpty, !owner.accounts.contains(where: { $0.id == flow.wizardAccount }) {
                        Text("固定账号不可用").tag(flow.wizardAccount).disabled(true)
                    }
                }.labelsHidden().disabled(!flow.editable)
            }
        default:
            introduction("确认配置", "完成设置不会发送消息或启动授权。")
            if let model = flow.model, let owner = flow.provider {
                let effort = model.id == flow.catalog?.model ? flow.catalog?.effort ?? model.defaultLevel : model.defaultLevel
                VStack(spacing: 0) {
                    line("供应商", owner.origin, owner.id)
                    Divider()
                    line("当前会话账号", flow.wizardAccount.isEmpty ? "由供应商选择" : "固定此账号",
                         flow.wizardAccount.isEmpty ? "自动选择" : flow.wizardAccount)
                    Divider()
                    line("默认模型", model.selector ?? model.id, model.title)
                    Divider()
                    line("上下文", input(model), model.context.formatted() + " tokens")
                    Divider()
                    line("思考档位", "", model.levels.isEmpty ? "不支持调整" : ModelSelection.label(effort))
                }.background(GlassInset(palette: palette))
                if flow.supportsDefaults {
                    Toggle("同时设为后续新会话的桌面默认模型（另行确认）", isOn: $flow.alsoDefault)
                        .toggleStyle(.checkbox).disabled(!flow.editable || flow.busy)
                }
            } else { note("账号或模型已不可用，请返回重新选择。", symbol: "exclamationmark.triangle") }
        }
    }

    @ViewBuilder var accounts: some View {
        customProviderAccounts
        HStack {
            Text("已连接的账号").font(.glass(.title))
            Spacer()
            Button(action: flow.connect) {
                Label("连接供应商…", systemImage: "plus").padding(.horizontal, 12).frame(height: 30)
                    .background(GlassInset(palette: palette))
            }.buttonStyle(GlassPress(motion: look.motion))
        }
        if flow.blocked {
            HStack {
                providerCopy("固定账号不可用", "发送已暂停。请重新连接，或明确选择其他可用身份。")
                action(flow.recoveryTitle, flow.askToRestore).disabled(!flow.editable)
            }.padding(12).background(GlassInset(palette: palette))
        }
        if flow.connectedIdentities.isEmpty {
            ProviderNotice(title: "还没有连接账号", detail: "可浏览所有供应商，只有获准的方式能添加账号。",
                                         symbol: "person.crop.circle", secondary: secondary)
        } else { identityList }
        if let identity = flow.selected, flow.connectedIdentities.contains(where: { $0.id == identity.id }) {
            Text("账号详情").font(.glass(.title))
            HStack(spacing: 12) {
                ProviderMark(id: identity.owner.id, size: 26, look: look, mark: identity.login?.mark)
                providerCopy(identity.account?.id ?? identity.owner.id, identity.owner.id + " · " + identity.caption)
            }
            VStack(spacing: 0) {
                line("接入方式", "", identity.login?.kindTitle ?? identity.caption)
                Divider()
                line("服务端点", "", identity.owner.origin)
                if let time = identity.account?.expiresAt {
                    Divider()
                    line("授权到期", "", Date(timeIntervalSince1970: TimeInterval(time) / 1000).formatted())
                }
                if identity.account != nil {
                    Divider()
                    HStack {
                        if flow.currentProvider == identity.owner.id {
                            let state = flow.blocked ? "已暂停" : flow.fixed.map { "固定账号 · " + $0 }
                                ?? "自动选择，实际账号以本轮回执为准。"
                            providerCopy("当前会话", state)
                            if identity.account?.pinnable == true {
                                action(flow.fixed == identity.account?.id ? "恢复自动" : "固定此账号", flow.askToPin)
                                    .disabled(!identity.available || !flow.editable)
                            }
                        } else {
                            providerCopy("当前会话", "请先在模型中心切换到此供应商。")
                            action("模型中心", { flow.context.show(.models) })
                        }
                    }.padding(12)
                }
                Divider()
                if identity.canLogout {
                    HStack {
                        providerCopy("仅在本地退出", "不撤销远端授权。退出后保留汇总用量。")
                        action("退出", flow.askToLogout, destructive: true).disabled(!flow.editable)
                    }.padding(12)
                } else if identity.login != nil {
                    line(identity.caption, "当前授权已过期，无法继续登录或退出。", "已过期")
                } else { line(identity.caption, "授权由外部配置提供，无法在此删除或更换凭据。", "只读") }
            }.background(GlassInset(palette: palette))
            if identity.login != nil { note("当前没有获准的远端撤销入口。") }
        }
        navigation("用量与额度", "查看轮次余额、请求归属和账号优先级。", "chart.bar", { flow.context.show(.usage) })
    }


    @ViewBuilder var confirmation: some View {
        if flow.page == .logout {
            introduction("仅在本地退出？", "将解除此账号的本地关联，保留汇总用量。此操作不会撤销远端授权。")
            if let item = flow.selected {
                line(item.owner.id, item.caption, item.account?.id ?? "").background(GlassInset(palette: palette))
                if let account = item.account?.id, account == flow.fixed, item.owner.id == flow.currentProvider {
                    note("当前会话固定了这个账号。退出后发送将暂停，直到你重新连接或恢复自动选择。",
                         symbol: "exclamationmark.triangle")
                }
            }
        } else if flow.page == .desktop {
            introduction("设为桌面默认模型？", "此设置影响后续新会话，账号固定只保留在当前会话。")
            if let model = flow.model {
                line("桌面默认", model.selector ?? model.id, model.title).background(GlassInset(palette: palette))
            }
        } else {
            introduction(flow.restoring ? "恢复自动选择？" : "固定此账号？", "仅影响当前会话后续请求。")
            line("当前会话", flow.currentProvider ?? "",
                 flow.restoring ? "自动选择" : flow.selected?.account?.id ?? "").background(GlassInset(palette: palette))
        }
    }

    private var identityList: some View {
        VStack(spacing: 2) {
            ForEach(flow.page == .accounts ? flow.connectedIdentities : flow.accounts) { item in
                let selected = flow.selected?.id == item.id
                let fixed = flow.fixed != nil && item.owner.id == flow.currentProvider && flow.fixed == item.account?.id
                let title = item.account.map { $0.id + " · " + item.owner.id } ?? item.owner.id
                choice(title, item.caption, owner: item.owner.id, mark: item.login?.mark,
                       selected: selected, choose: { flow.select(item) }) {
                    Text(item.available && fixed ? "已固定" : item.status)
                        .font(.glass(.caption)).foregroundStyle(Color(nsColor: item.available ? palette.success : palette.warning))
                    if fixed { Image(systemName: "pin.fill").foregroundStyle(accent) }
                    else if selected { Image(systemName: "checkmark").foregroundStyle(accent) }
                }.id(item.id).disabled(flow.page == .intro && (!flow.editable || !item.available))
            }
        }.padding(4).background(GlassInset(palette: palette))
    }

    private func input(_ model: ModelOption) -> String {
        model.vision.map { $0 ? "文本与图片" : "仅文本" } ?? "图片能力未知"
    }

    private func introduction(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.glass(wizard ? .panelTitle : .title))
            Text(detail).font(.glass(.caption)).foregroundStyle(secondary)
        }.padding(.bottom, 5)
    }

    private func line(_ title: String, _ detail: String, _ value: String) -> some View {
        HStack(spacing: 14) {
            providerCopy(title, detail)
            Text(value).multilineTextAlignment(.trailing).lineLimit(2).truncationMode(.middle)
        }.padding(12)
    }

    private func navigation(_ title: String, _ detail: String, _ symbol: String,
                            _ perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            HStack(spacing: 12) {
                Image(systemName: symbol).settingsSymbol().foregroundStyle(secondary).accessibilityHidden(true)
                providerCopy(title, detail)
                Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(secondary)
            }.padding(13).background(GlassInset(palette: palette))
        }.buttonStyle(GlassPress(motion: look.motion))
    }
}
