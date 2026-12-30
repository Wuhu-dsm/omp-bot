import SwiftUI
import ImageIO

@MainActor
final class ImageGallery: ObservableObject {
    static let steps: [CGFloat] = [0.5, 0.75, 1, 1.5, 2]
    let images: [Data]
    let names: [String]
    let numbers: [Int?]
    @Published var index: Int
    @Published var zoom: CGFloat = 1
    var close: (() -> Void)?

    init(_ images: [Data], index: Int, names: [String] = [], numbers: [Int?] = []) {
        self.images = images
        self.index = index
        self.names = names
        self.numbers = numbers
    }

    func step(_ delta: Int) {
        guard !images.isEmpty else { return }
        index = (index + delta + images.count) % images.count
    }

    var paging: Bool { images.count > 1 }

    func makePanel(in parent: NSWindow, theme: DesktopAppearance) -> GalleryPanel {
        let display = parent.screen ?? NSScreen.main
        let panel = GalleryPanel(contentRect: display?.frame ?? parent.frame,
                                 styleMask: .borderless, backing: .buffered, defer: true)
        panel.gallery = self
        panel.title = "图片预览"
        panel.collectionBehavior = [.fullScreenAuxiliary, .transient]
        panel.hasShadow = false
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false
        panel.origin = parent
        panel.source = parent.firstResponder
        panel.apply(theme)
        close = { [weak panel] in panel?.close() }
        NotificationCenter.default.addObserver(panel, selector: #selector(GalleryPanel.parentClosed),
                                               name: NSWindow.willCloseNotification, object: parent)
        return panel
    }

    func show(in parent: NSWindow, theme: DesktopAppearance) {
        guard images.indices.contains(index) else { return }
        let panel = makePanel(in: parent, theme: theme)
        parent.addChildWindow(panel, ordered: .above)
        panel.makeKeyAndOrderFront(nil)
    }

    var name: String {
        let file = names.indices.contains(index) ? names[index] : ""
        if numbers.indices.contains(index), let number = numbers[index] {
            return file.isEmpty ? "图片 #\(number)" : "#\(number)  " + file
        }
        return file.isEmpty ? "图片 \(index + 1)" : file
    }

    var picture: NSImage? {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                       kCGImageSourceCreateThumbnailWithTransform: true,
                                       kCGImageSourceThumbnailMaxPixelSize: 4096]
        guard images.indices.contains(index), let source = CGImageSourceCreateWithData(images[index] as CFData, nil),
              let kind = CGImageSourceGetType(source) as String?, kind != "public.svg-image",
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return NSImage(cgImage: image, size: .zero)
    }
}

final class GalleryPanel: NSPanel {
    fileprivate var gallery: ImageGallery?
    fileprivate weak var origin: NSWindow?
    fileprivate weak var source: NSResponder?
    override var canBecomeKey: Bool { true }

    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        screen?.frame ?? frameRect
    }

    func apply(_ theme: DesktopAppearance) {
        guard let gallery else { return }
        appearance = NSAppearance(named: theme.isDark ? .darkAqua : .aqua)
        backgroundColor = theme.palette.stock
        let host = NSHostingView(rootView: GalleryView(gallery: gallery, theme: theme,
            margins: screen.map { screen in
                let safe = screen.visibleFrame, rect = screen.frame
                return EdgeInsets(top: max(rect.maxY - safe.maxY, screen.safeAreaInsets.top) + 14,
                                  leading: safe.minX - rect.minX + 18,
                                  bottom: safe.minY - rect.minY + 16,
                                  trailing: rect.maxX - safe.maxX + 18)
            } ?? EdgeInsets()))
        host.matchContainer()
        contentView = host
    }

    @objc fileprivate func parentClosed() {
        origin = nil
        close()
    }

    override func close() {
        // AppKit may detach the child before the close notification arrives.
        let owner = origin, restore = source
        origin = nil
        source = nil
        parent?.removeChildWindow(self)
        NotificationCenter.default.removeObserver(self)
        super.close()
        gallery?.close = nil
        gallery = nil
        contentView = nil
        guard let owner else { return }
        if owner.isVisible { owner.makeKey() }
        if let view = restore as? NSView, view.window !== owner { return }
        if let restore { owner.makeFirstResponder(restore) }
    }

    override func cancelOperation(_ sender: Any?) { close() }

    override func keyDown(with event: NSEvent) {
        guard event.modifierFlags.intersection([.command, .option, .control]).isEmpty else {
            super.keyDown(with: event)
            return
        }
        switch event.keyCode {
        case 53: close()
        case 123, 124: gallery?.step(event.keyCode == 123 ? -1 : 1)
        default: super.keyDown(with: event)
        }
    }
}

private struct GalleryView: View {
    @ObservedObject var gallery: ImageGallery
    let theme: DesktopAppearance
    let margins: EdgeInsets

    private var glass: some View {
        GlassSurface(glass: theme.usesGlass, dark: theme.isDark, radius: GlassMetrics.railRadius,
                     solid: theme.palette.chrome, border: theme.palette.border)
    }

    var body: some View {
        ZStack {
            GeometryReader { box in
                if let image = gallery.picture {
                    let size = min(box.size.width / image.size.width, box.size.height / image.size.height) * gallery.zoom
                    ScrollView([.horizontal, .vertical]) {
                        Image(nsImage: image).resizable().accessibilityLabel(gallery.name)
                            .frame(width: image.size.width * size, height: image.size.height * size)
                            .frame(minWidth: box.size.width, minHeight: box.size.height)
                    }.id(gallery.index)
                } else {
                    Text("无法预览此图").frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .padding(.vertical, 48)
            .padding(.horizontal, gallery.paging ? 48 : 0)

            VStack(spacing: 0) {
                HStack(spacing: 16) {
                    Text(gallery.name).lineLimit(1).truncationMode(.middle)
                        .padding(.horizontal, 14).frame(height: 36).background(glass)
                    Spacer()
                    Button { gallery.close?() } label: { Image(systemName: "xmark").frame(width: 36, height: 36) }
                        .background(glass).accessibilityLabel("关闭图片").help("关闭图片（Esc）")
                        .keyboardShortcut(.cancelAction)
                }
                Spacer()
                if gallery.paging {
                    HStack {
                        step(-1).keyboardShortcut(.leftArrow, modifiers: [])
                        Spacer()
                        step(1).keyboardShortcut(.rightArrow, modifiers: [])
                    }
                }
                Spacer()
                HStack(spacing: 10) {
                    if gallery.paging {
                        Text("\(gallery.index + 1) / \(gallery.images.count)")
                            .foregroundStyle(Color(nsColor: theme.palette.muted)).padding(.leading, 6)
                        Divider().frame(height: 14)
                    }
                    Menu {
                        ForEach(ImageGallery.steps, id: \.self) { value in
                            Button("\(Int(value * 100))%") { gallery.zoom = value }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Text("\(Int(gallery.zoom * 100))%")
                            Image(systemName: "chevron.down").font(.caption2)
                        }.frame(minWidth: 62, minHeight: 32)
                    }
                    .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                    .accessibilityLabel("缩放图片").help("缩放图片")
                }
                .monospacedDigit().padding(.horizontal, 9).frame(height: 36).background(glass)
            }
        }
        .padding(margins)
        .font(.glass(.labelStrong))
        .buttonStyle(GlassPress(motion: theme.animatesControls, radius: GlassMetrics.railRadius))
        .foregroundStyle(Color(nsColor: theme.palette.ink))
        .background(Color(nsColor: theme.palette.stock))
        .environment(\.colorScheme, theme.isDark ? .dark : .light)
    }

    private func step(_ value: Int) -> some View {
        Button { gallery.step(value) } label: {
            Image(systemName: value < 0 ? "chevron.left" : "chevron.right")
                .frame(width: 40, height: 40)
        }
        .background(glass)
        .accessibilityLabel(value < 0 ? "上一张" : "下一张")
        .help(value < 0 ? "上一张" : "下一张")
    }
}
