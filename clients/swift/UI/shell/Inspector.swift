import OmpClient
import SwiftUI

final class Inspector: Plane {
    private let look: DesktopAppearance
    private let surface: Panel
    private let path: URL
    private let branch: String
    private var details = InspectorDetails(WorkspaceState())
    private(set) lazy var host = NSHostingView(rootView: content())
    var onClose, onStop, onRetry, onForget, onPreview, onClue: (() -> Void)?
    var showingAppearance = false {
        didSet { if oldValue != showingAppearance { host.rootView = content() } }
    }

    init(_ look: DesktopAppearance, path: URL, branch: String) {
        self.look = look
        self.path = path
        self.branch = branch
        surface = Panel(look, .right)
        super.init(frame: .zero)
        host.matchContainer()
        install(surface, host)
    }

    required init?(coder: NSCoder) { nil }

    private func content() -> InspectorContent {
        InspectorContent(path: path, branch: branch, details: details, showingAppearance: showingAppearance,
                         animateSwitch: !isHidden && window?.isKeyWindow == true && look.animatesControls,
                         appearance: AppearanceDrawer(look, preview: { [weak self] in self?.onPreview?() },
                                                      clue: { [weak self] in self?.onClue?() }),
                         close: { [weak self] in self?.onClose?() },
                         stop: { [weak self] in self?.onStop?() },
                         retry: { [weak self] in self?.onRetry?() },
                         forget: { [weak self] in self?.onForget?() })
    }

    func apply() {
        surface.apply()
        host.rootView = content()
    }

    func update(_ state: WorkspaceState) {
        let next = InspectorDetails(state)
        guard details != next else { return }
        details = next
        if !showingAppearance { host.rootView = content() }
    }

    override func layout() {
        super.layout()
        surface.frame = bounds
        host.frame = bounds
    }
}

struct InspectorDetails: Equatable {
    let runID: String?
    let progress, permission, service, queue: String
    let connected, canStop, failed, canForget: Bool

    init(_ state: WorkspaceState) {
        let info = state.service
        runID = state.active?.id
        progress = state.active.map { $0.state.label + " · " + String($0.id.prefix(8)) } ?? "新建会话"
        if state.welcome {
            permission = info?.chatOnly == true ? "纯对话 · 工具已关闭" : "工具调用需确认"
        } else {
            switch state.rights {
            case .edit: permission = "本窗口可编辑"
            case .observe: permission = "只读"
            case .locked: permission = "外部程序占用"
            }
        }
        service = info.map { $0.stopping ? "正在停止" : $0.running ? "运行中" : "待机" } ?? "未连接"
        queue = info.map { "当前有 \($0.active) 个任务" } ?? "连接后可继续对话"
        connected = state.connected
        canStop = connected && info?.stopping == false
        failed = state.active?.state == .failed
        canForget = failed && connected && state.rights == .edit
    }
}

struct InspectorContent: View {
    let path: URL
    let branch: String
    let details: InspectorDetails
    let showingAppearance, animateSwitch: Bool
    let appearance: AppearanceDrawer
    let close, stop, retry, forget: () -> Void

    @Environment(\.colorSchemeContrast) private var contrast
    private var palette: Palette { appearance.palette }
    private var glyph: Color {
        if contrast == .increased { return Color(nsColor: palette.ink) }
        return Color(nsColor: appearance.dark && appearance.scene != nil ? palette.secondary : palette.accent)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(showingAppearance ? "外观设置" : "会话与服务")
                    .font(.glass(.title))
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                let name = showingAppearance ? "关闭外观设置" : "关闭详情"
                Button(action: close) {
                    Image(systemName: "xmark").font(.system(size: 12, weight: .medium))
                        .frame(width: 28, height: 28)
                }
                .buttonStyle(GlassPress(motion: appearance.motion, radius: 14))
                .accessibilityLabel(Text(name)).help(Text(name))
            }
            .padding(.leading, 9).padding(.trailing, 2).frame(height: 32)
            .background {
                GlassSurface(glass: palette.usesGlass, dark: appearance.dark, radius: 16,
                             solid: palette.control, border: palette.border)
            }
            .padding(.horizontal, 8).frame(height: 48)

            ScrollView {
                Group {
                    if showingAppearance { appearance }
                    else { session }
                }
                .padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 18)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .id(showingAppearance)
            .transition(.opacity.combined(with: .offset(y: 6)))
        }
        .padding(.bottom, 9)
        .animation(animateSwitch ? GlassMotion.selection : nil, value: showingAppearance)
        .font(.glass(.label))
        .foregroundStyle(Color(nsColor: palette.ink))
        .tint(Color(nsColor: palette.accent))
        .environment(\.colorScheme, appearance.dark ? .dark : .light)
    }

    private var session: some View {
        VStack(alignment: .leading, spacing: 8) {
            row("folder", path.lastPathComponent).help(path.path)
            row("point.3.connected.trianglepath.dotted", branch).help(branch)
            row("lock.shield", details.permission)
            row("bubble.left.and.text.bubble.right", details.progress).help(details.runID ?? details.progress)
            if details.failed {
                action("清除失败原文", "trash", forget)
                    .accessibilityLabel("清除本次失败请求的原文")
                    .disabled(!details.canForget).opacity(details.canForget ? 1 : 0.5)
            }
            Rectangle().fill(Color(nsColor: contrast == .increased ? palette.secondary : palette.line))
                .opacity(contrast == .increased ? 1 : 0.4).frame(height: GlassStroke.separator).padding(.vertical, 10)
            Text("后台服务").font(.glass(.labelStrong)).accessibilityAddTraits(.isHeader)
            row("desktopcomputer", details.service)
            Text(details.queue).font(.glass(.caption))
                .foregroundStyle(Color(nsColor: contrast == .increased ? palette.ink : palette.muted)).padding(.bottom, 6)
            if details.connected {
                action("停止后台服务", "stop.circle", stop)
                    .disabled(!details.canStop).opacity(details.canStop ? 1 : 0.5)
            } else {
                action("重新连接", "arrow.clockwise", retry).accessibilityLabel("重新连接服务")
            }
        }
    }

    private func row(_ symbol: String, _ value: String) -> some View {
        HStack(spacing: 9) {
            Image(systemName: symbol).frame(width: 17).foregroundStyle(glyph)
            Text(value).lineLimit(1).truncationMode(.middle)
        }
        .frame(maxWidth: .infinity, minHeight: 26, alignment: .leading)
    }

    private func action(_ name: String, _ icon: String, _ command: @escaping () -> Void) -> some View {
        Button(action: command) {
            Label(name, systemImage: icon).frame(maxWidth: .infinity, minHeight: 34)
                .background(GlassInset(palette: palette))
        }
        .buttonStyle(GlassPress(motion: appearance.motion))
    }
}
