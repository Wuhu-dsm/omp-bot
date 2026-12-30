import SwiftUI
import OmpClient

extension SettingsContent {
    private var look: DesktopAppearance { form.look }

    private func preference<Value>(_ key: WritableKeyPath<DesktopOptions, Value>) -> Binding<Value> {
        Binding(get: { form.options[keyPath: key] }, set: { value in
            form.change { $0[keyPath: key] = value }
        })
    }

    private func local<Value: Equatable, Control: View>(_ title: String, _ hint: String,
            _ key: WritableKeyPath<DesktopOptions, Value>, @ViewBuilder control: () -> Control) -> some View {
        let baseline = DesktopOptions()[keyPath: key]
        return row(title, hint) {
            HStack(spacing: 6) {
                control()
                reset(title, enabled: form.options[keyPath: key] != baseline) {
                    form.change { $0[keyPath: key] = baseline }
                }
            }
        }
    }

    private func flag(_ title: String, _ hint: String, _ key: WritableKeyPath<DesktopOptions, Bool>) -> some View {
        local(title, hint, key) {
            Toggle(title, isOn: preference(key)).toggleStyle(.switch).controlSize(.small).labelsHidden()
        }
    }

    @ViewBuilder var appearance: some View {
        block("窗口") {
            local("外观模式", "更改后即时预览主窗口。", \.theme.mode) {
                Picker("主题", selection: preference(\.theme.mode)) {
                    Text("跟随系统").tag(DesktopTheme.Mode.system)
                    Text("浅色").tag(DesktopTheme.Mode.light)
                    Text("深色").tag(DesktopTheme.Mode.dark)
                }
                .pickerStyle(.segmented).labelsHidden().frame(width: compact ? 175 : 205)
            }
            rule
            row("风景背景", "关闭后使用纯色背景，重新开启时保留选择。") {
                let theme = form.options.theme
                HStack(spacing: 6) {
                    Toggle("风景背景", isOn: preference(\.theme.scenery))
                        .toggleStyle(.switch).controlSize(.small).labelsHidden()
                    reset("风景背景", enabled: theme.scenery || theme.darkScene != nil || theme.lightScene != nil) {
                        form.change { $0.reset(.scenery) }
                    }
                }
            }
            if look.hasScenery {
                sceneBrowser
            }
            rule
            flag("界面动效", "控制窗口过渡和风景动画。", \.theme.motion)
            rule
            flag("降低透明度", "增强窗口内容与背景的对比。", \.theme.reduceTransparency)
        }
        block("字体与字号") {
            local("聊天字体", "用于对话和输入框。", \.controls.font) {
                Picker("聊天字体", selection: preference(\.controls.font)) {
                    Text("跟随外观").tag(DesktopControls.Font.system)
                    Text("Geist").tag(DesktopControls.Font.geist)
                    Text("Ioskeley Mono").tag(DesktopControls.Font.ioskeleyMono)
                }
                .labelsHidden().frame(width: compact ? 145 : 175)
            }
            rule
            local("字号", "", \.controls.customSize) {
                Slider(value: Binding(get: { Double(look.composerFont.pointSize) }, set: { size in
                    form.change { $0.controls.size = Int(size.rounded()) }
                }), in: 13...19, step: 1)
                    .frame(width: compact ? 112 : 185).accessibilityLabel("字号")
                Text("\(Int(look.composerFont.pointSize)) 磅").monospacedDigit().frame(width: 42)
            }
            rule
            Text("今天想做点什么？   catboy · ABC 012345")
                .font(Font(look.composerFont)).fixedSize(horizontal: false, vertical: true)
                .padding(gap).frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("settings.font.preview")
        }
        block("底部状态栏") {
            flag("上下文窗口", "显示当前会话的上下文占用。", \.controls.showContext)
            rule
            flag("内存用量", "", \.controls.showMemory)
        }
    }

    private var sceneBrowser: some View {
        HStack(spacing: 9) {
            ForEach(look.scenes, id: \.id) { scene in thumbnail(scene) }
        }
        .padding(.horizontal, gap)
        .padding(.bottom, gap)
    }

    func thumbnail(_ scene: Landscape) -> some View {
        let selected = look.sceneID == scene.id
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        let width = contrast == .increased ? GlassStroke.contrast : GlassStroke.selection
        return Button { form.scene(scene) } label: {
            Image(nsImage: scene.preview).resizable().scaledToFill()
                .frame(width: compact ? 102 : 117, height: compact ? 60 : 69)
                .overlay(LinearGradient(colors: [.clear, .black.opacity(0.6)], startPoint: .center, endPoint: .bottom))
                .overlay(alignment: .bottomLeading) {
                    Text(scene.label).font(.glass(.captionStrong))
                        .foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.85).padding(7)
                }
                .overlay(alignment: .topTrailing) {
                    if selected {
                        Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette)
                            .foregroundStyle(.white, accent).padding(5)
                    }
                }
                .clipShape(shape)
                .overlay {
                    if selected {
                        shape.inset(by: -width).stroke(contrast == .increased ? Color(nsColor: p.ink) : accent, lineWidth: width)
                    }
                }
        }
        .buttonStyle(press)
        .accessibilityLabel(scene.label)
        .accessibilityIdentifier("settings.scene." + scene.id)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder var keys: some View {
        block("输入框") {
            local("发送按键", "Shift ↩ 始终换行。", \.controls.sendKey) {
                Picker("发送按键", selection: preference(\.controls.sendKey)) {
                    Text("回车 ↩").tag(DesktopControls.SendKey.enter)
                    Text("⌘ ↩").tag(DesktopControls.SendKey.commandEnter)
                }.labelsHidden().frame(width: 107)
            }
        }
        if let recorder = form.recorder {
            let modified = recorder.preview.modified
            HStack {
                heading("快捷键")
                Spacer()
                Button("还原全部") { form.restoreKeys() }.buttonStyle(.borderless)
                    .disabled(modified.isEmpty)
            }
            Picker("筛选快捷键", selection: $form.modifiedKeys) {
                Text("全部").tag(false)
                Text("已修改 \(modified.count)").tag(true)
            }
            .pickerStyle(.segmented).labelsHidden().frame(width: 173)
            if form.displayedActions.isEmpty {
                information("没有修改的快捷键。", "keyboard")
            } else {
                block {
                    ForEach(form.displayedActions, id: \.self) { action in
                        if action != form.displayedActions.first { rule }
                        bindingRow(recorder, action)
                    }
                }
            }
            if !form.modifiedKeys {
                detail("快速选模 \(recorder.preview.quick.shortcutLabel) · 反向轮换 \(recorder.preview.backward.shortcutLabel)")
            }
            if let warning = form.keyWarning {
                information(warning, "exclamationmark.triangle")
            } else {
                detail("点按组合键开始录制，Esc 取消。应用更改后，新快捷键才会生效。")
            }
        } else if !form.busy {
            information("暂时无法读取快捷键。已保留当前按键。")
        }
    }

    private func bindingRow(_ recorder: ShortcutRecorder, _ action: DesktopAction) -> some View {
        let recording = recorder.recording == action
        let changed = recorder.preview.modified.contains(action)
        let title = action.settingName
        let current = recorder.preview[action]
        return row(title, recording ? "按住 ⌘ 或 ⌃，再按字母、数字或逗号。" :
                    current.approvalAction != nil ? "审批期间由审批操作优先使用。" : "") {
            if changed && !recording && !compact { chip("已修改") }
            Button {
                if recording { form.cancelRecording() } else { form.beginRecording(action) }
            } label: {
                Text(recording ? "等待按键…" : current.shortcutLabel)
                    .font(.glass(.labelStrong)).frame(minWidth: 71, minHeight: 28)
                    .padding(.horizontal, 6).background(GlassInset(palette: p))
                    .overlay(RoundedRectangle(cornerRadius: GlassMetrics.controlRadius)
                        .stroke(recording ? accent : .clear, lineWidth: GlassStroke.focus))
            }
            .buttonStyle(press)
            .accessibilityLabel("录制" + title)
            .accessibilityValue(recording ? "等待按键" : current.shortcutLabel)
            .accessibilityIdentifier("settings.record." + action.rawValue)
            reset(title, enabled: changed) { form.restoreKeys(action) }
        }
    }
}
