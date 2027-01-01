import SwiftUI
import OmpClient

struct CustomProviderDraft {
    struct Model: Identifiable {
        let id = UUID()
        var identifier = ""
        var name = ""
    }

    let adding, hasKey: Bool
    var identifier, address, api: String
    var key = ""
    var anonymous: Bool
    var models: [Model]

    init(_ provider: CustomProviderDirectory.Provider? = nil, defaultAPI: String? = nil) {
        adding = provider == nil
        hasKey = provider?.hasKey == true
        identifier = provider?.id ?? ""
        address = provider?.baseUrl ?? ""
        api = provider == nil ? defaultAPI ?? "" : provider?.api ?? ""
        anonymous = provider?.anonymous == true
        models = provider?.models.map { Model(identifier: $0.id, name: $0.name ?? "") } ?? []
        if models.isEmpty { models.append(Model()) }
    }

    private func clean(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

    var ready: Bool {
        let ids = models.map { clean($0.identifier) }
        return clean(identifier).wholeMatch(of: /[a-z0-9][a-z0-9._-]{0,63}/) != nil &&
            !clean(address).isEmpty && (!adding || !api.isEmpty) && (anonymous || !adding || !clean(key).isEmpty) &&
            !ids.isEmpty && ids.allSatisfy { !$0.isEmpty && $0.utf16.count <= 128 } && Set(ids).count == ids.count &&
            models.allSatisfy { clean($0.name).utf16.count <= 128 }
    }

    var change: CustomProviderChange {
        let values = models.map { row in
            let name = clean(row.name)
            return CustomProviderModel(id: clean(row.identifier), name: name.isEmpty ? nil : name)
        }
        let credential: CustomProviderChange.Credential = anonymous ? .anonymous :
            clean(key).isEmpty ? .keep : .replace(clean(key))
        return .save(id: clean(identifier), adding: adding, address: clean(address), api: api.isEmpty ? nil : api,
                     credential: credential, models: values)
    }
}

struct CustomProviderForm: View {
    @Binding var draft: CustomProviderDraft
    let apis: [String]
    @ObservedObject var look: DesktopAppearance
    let enabled: Bool
    private var palette: Palette { look.palette }

    private enum Field: Hashable { case identity, address, key, model(UUID), name(UUID) }
    @FocusState private var field: Field?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 10) {
                input("供应商标识", .identity, inline: true) {
                    TextField("供应商标识", text: $draft.identifier, prompt: Text("my-provider"))
                }.disabled(!draft.adding)
                input("API 地址", .address, inline: true) {
                    TextField("API 地址", text: $draft.address, prompt: Text("https://example.com/v1"))
                }
                HStack(spacing: 12) {
                    Picker("协议", selection: $draft.api) {
                        if draft.api.isEmpty || !draft.adding { Text("沿用当前协议").tag("") }
                        if !draft.api.isEmpty, !apis.contains(draft.api) { Text(draft.api).tag(draft.api) }
                        ForEach(apis, id: \.self) { Text($0).tag($0) }
                    }.buttonPointer()
                    Spacer(minLength: 0)
                    Toggle("无需 API 密钥", isOn: $draft.anonymous)
                        .buttonPointer().toggleStyle(.switch).controlSize(.small).fixedSize()
                }.frame(minHeight: 32)
                if !draft.anonymous {
                    input("API 密钥", .key, inline: true) {
                        SecureField("API 密钥", text: $draft.key,
                                    prompt: Text(draft.hasKey ? "已保存，留空保留" : "输入 API 密钥"))
                    }
                }
            }.padding(14).background(DesktopSurface(palette: palette, role: .tile))
            HStack {
                Text("模型").font(.desktop(.title))
                Spacer()
                Button {
                    let row = CustomProviderDraft.Model()
                    draft.models.append(row)
                    field = .model(row.id)
                } label: {
                    HStack(spacing: 6) {
                        NianGaoSymbol(.plus, look, size: 16)
                        Text("添加模型")
                    }
                }
                .buttonStyle(DesktopButtonStyle(palette: palette, motion: look.animatesControls, kind: .secondary))
            }
            VStack(spacing: 10) {
                ForEach($draft.models) { $row in
                    HStack(spacing: 10) {
                        input("模型 ID", .model(row.id)) {
                            TextField("模型 ID", text: $row.identifier, prompt: Text("输入模型 ID"))
                        }
                        input("显示名称", .name(row.id)) {
                            TextField("显示名称", text: $row.name, prompt: Text("显示名称（可选）"))
                        }
                        Button {
                            let removed = row.id
                            draft.models.removeAll { $0.id == removed }
                        } label: {
                            Image(systemName: "minus.circle").settingsSymbol().frame(width: 32, height: 32)
                        }
                        .buttonStyle(DesktopPress(motion: look.animatesControls, radius: 16, palette: palette))
                        .help("移除此模型")
                        .accessibilityLabel("移除此模型")
                        .disabled(draft.models.count == 1)
                    }
                }
            }.padding(14).background(DesktopSurface(palette: palette, role: .tile))
        }
        .disabled(!enabled)
        .task { field = draft.adding ? .identity : .address }
    }

    private func input<Content: View>(_ label: String, _ id: Field, inline: Bool = false,
                                      @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 10) {
            if inline {
                Text(label).font(.desktop(.label)).frame(width: 72, alignment: .leading)
                    .accessibilityHidden(true)
            }
            content().textFieldStyle(.plain).focused($field, equals: id)
                .accessibilityLabel(label)
                .padding(.horizontal, 12).frame(height: 36)
                .background(DesktopInset(palette: palette))
                .overlay {
                    RoundedRectangle(cornerRadius: DesktopMetrics.controlRadius, style: .continuous)
                        .strokeBorder(Color(nsColor: palette.focus).opacity(field == id ? 1 : 0),
                                      lineWidth: DesktopStroke.focus)
                        .allowsHitTesting(false)
                }
        }
    }
}

extension ProviderContent {
    @ViewBuilder var customProviderAccounts: some View {
        if flow.context.connection?.supportsDeviceAuthorization == true {
            HStack {
                Text("自定义供应商").font(.desktop(.title))
                Spacer()
                if let directory = flow.customDirectory {
                    if flow.catalog?.items.contains(where: { model in directory.items.contains { $0.id == model.provider } }) == true {
                        action("选择模型…") { flow.context.show(.models) }
                    }
                    action("新增供应商…") { flow.editCustom() }.disabled(!flow.canEditCustom)
                }
            }
            if let directory = flow.customDirectory, !directory.items.isEmpty {
                VStack(spacing: 0) {
                    ForEach(directory.items) { row in
                        customProviderRow(row)
                        if row.id != directory.items.last?.id { Divider() }
                    }
                }.background(DesktopSurface(palette: palette, role: .tile))
            }
            if let error = flow.customError {
                HStack {
                    note(error, symbol: "exclamationmark.triangle")
                    Spacer()
                    action("重新读取") { Task { await flow.refreshCustomProviders() } }
                }
            }
        }
    }

    private func customProviderRow(_ row: CustomProviderDirectory.Provider) -> some View {
        let label = HStack(spacing: 8) {
            ProviderMark(id: row.id, size: 24, look: look).accessibilityHidden(true)
            providerCopy(row.id, row.models.map { $0.name ?? $0.id }.joined(separator: "、"))
        }
        let actions = HStack(spacing: 8) {
            action("编辑…") { flow.editCustom(row) }.accessibilityLabel("编辑 " + row.id)
            action("删除…", { flow.deleteCustom(row) }, destructive: true).accessibilityLabel("删除 " + row.id)
        }.disabled(!flow.canEditCustom)
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { label.frame(minWidth: 156); actions }
            VStack(alignment: .trailing, spacing: 10) { label; actions }
        }.padding(10)
    }

    @ViewBuilder var customDeletion: some View {
        if let provider = flow.customDelete {
            providerCopy(provider.id, "删除后，此供应商的已配置模型将从模型列表移除。", role: .title)
                .padding(14).background(DesktopSurface(palette: palette, role: .tile))
            if let error = flow.customError { note(error, symbol: "exclamationmark.triangle") }
        }
    }
}
