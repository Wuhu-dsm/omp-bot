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
            Toggle(title, isOn: preference(key)).buttonPointer().toggleStyle(.switch).controlSize(.small).labelsHidden()
        }
    }

    @ViewBuilder var appearance: some View {
        block("窗口") {
            local("外观模式", "更改后即时预览主窗口。", \.theme.mode) {
                ThemeButtons(look: look, palette: p, dark: look.isDark, motion: look.animatesControls) { mode in
                    form.change { $0.theme.mode = mode }
                }
            }
            rule
            flag("界面动效", "控制窗口过渡、选择和角色动画。", \.theme.motion)
            rule
            flag("降低透明度", "用纯色背景显示浮动菜单。", \.theme.reduceTransparency)
        }
        block("字体与字号") {
            local("聊天字体", "用于对话和输入框。", \.controls.font) {
                Picker("聊天字体", selection: preference(\.controls.font)) {
                    Text("系统字体").tag(DesktopControls.Font.system)
                    Text("系统圆体").tag(DesktopControls.Font.geist)
                    Text("系统等宽").tag(DesktopControls.Font.ioskeleyMono)
                }.buttonPointer()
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
        block("界面信息") {
            flag("上下文窗口", "显示当前会话的上下文占用。", \.controls.showContext)
            rule
            flag("内存用量", "在更多菜单显示客户端与宿主的内存摘要。", \.controls.showMemory)
        }
    }

    @ViewBuilder var keys: some View {
        block("输入框") {
            local("发送按键", "Shift ↩ 始终换行。", \.controls.sendKey) {
                Picker("发送按键", selection: preference(\.controls.sendKey)) {
                    Text("回车 ↩").tag(DesktopControls.SendKey.enter)
                    Text("⌘ ↩").tag(DesktopControls.SendKey.commandEnter)
                }.buttonPointer().labelsHidden().frame(width: 107)
            }
        }
        if let recorder = form.recorder {
            let modified = recorder.preview.modified
            HStack {
                heading("快捷键")
                Spacer()
                Button("还原全部") { form.restoreKeys() }.buttonStyle(.borderless).buttonPointer()
                    .disabled(modified.isEmpty)
            }
            DesktopSegments(options: [(false, "全部"), (true, "已修改 \(modified.count)")],
                            selection: $form.modifiedKeys, palette: p, motion: look.animatesControls)
                .accessibilityLabel("筛选快捷键")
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
                    .font(.desktop(.labelStrong)).frame(minWidth: 71, minHeight: 28)
                    .padding(.horizontal, 6).background(DesktopInset(palette: p))
                    .overlay(RoundedRectangle(cornerRadius: DesktopMetrics.controlRadius, style: .continuous)
                        .stroke(recording ? accent : .clear, lineWidth: DesktopStroke.focus))
            }
            .buttonStyle(press)
            .accessibilityLabel("录制" + title)
            .accessibilityValue(recording ? "等待按键" : current.shortcutLabel)
            .accessibilityIdentifier("settings.record." + action.rawValue)
            reset(title, enabled: changed) { form.restoreKeys(action) }
        }
    }
}
