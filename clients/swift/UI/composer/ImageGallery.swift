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

    func show(in parent: NSWindow, theme: DesktopAppearance) {
        let width = max(460, min(1000, parent.frame.width - 48))
        let height = max(340, min(720, parent.frame.height - 48))
        let panel = NSPanel(contentRect: .init(x: 0, y: 0, width: width, height: height),
                            styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: true)
        panel.appearance = NSAppearance(named: theme.isDark ? .darkAqua : .aqua)
        panel.backgroundColor = theme.palette.chrome
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.minSize = NSSize(width: 430, height: 280)
        panel.contentView = NSHostingView(rootView: GalleryView(gallery: self, theme: theme))
        close = { [weak parent, weak panel] in if let panel { parent?.endSheet(panel) } }
        let initial = parent.firstResponder
        parent.beginSheet(panel) { [weak parent, weak initial] _ in
            if let initial { parent?.makeFirstResponder(initial) }
        }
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
        guard let source = CGImageSourceCreateWithData(images[index] as CFData, nil),
              let kind = CGImageSourceGetType(source) as String?, kind != "public.svg-image",
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return NSImage(cgImage: image, size: .zero)
    }
}

private struct GalleryView: View {
    @ObservedObject var gallery: ImageGallery
    let theme: DesktopAppearance
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(gallery.name).lineLimit(1).truncationMode(.middle)
                Spacer()
                Menu("\(Int(gallery.zoom * 100))%") {
                    ForEach(ImageGallery.steps, id: \.self) { value in
                        Button("\(Int(value * 100))%") { gallery.zoom = value }
                    }
                }.frame(width: 84)
                Button { gallery.close?() } label: { Image(systemName: "xmark").frame(width: 30, height: 30) }
                    .help("关闭图片").keyboardShortcut(.cancelAction)
            }.padding(.horizontal, 18).frame(height: 48)
            GeometryReader { box in
                ZStack {
                    if let image = gallery.picture {
                        let fit = min(box.size.width / image.size.width, box.size.height / image.size.height)
                        let size = fit * gallery.zoom
                        ScrollView([.horizontal, .vertical]) {
                            Image(nsImage: image).resizable()
                                .frame(width: image.size.width * size, height: image.size.height * size)
                                .frame(minWidth: box.size.width, minHeight: box.size.height)
                        }.id(gallery.index)
                    } else { Text("无法预览此图") }
                    if gallery.images.count > 1 {
                        HStack {
                            step(-1).keyboardShortcut(.leftArrow, modifiers: [])
                            Spacer()
                            step(1).keyboardShortcut(.rightArrow, modifiers: [])
                        }.padding(14)
                    }
                }.background(Color(nsColor: theme.palette.stock))
            }
            Text("\(gallery.index + 1) / \(gallery.images.count)").monospacedDigit().frame(height: 30)
        }
        .buttonStyle(GlassPress(motion: theme.motion && !reduce, radius: 16))
        .foregroundStyle(Color(nsColor: theme.palette.ink))
        .background(Color(nsColor: theme.palette.chrome))
        .environment(\.colorScheme, theme.isDark ? .dark : .light).ignoresSafeArea()
    }

    private func step(_ value: Int) -> some View {
        Button { gallery.step(value) } label: {
            Image(systemName: value < 0 ? "chevron.left" : "chevron.right")
                .frame(width: 36, height: 36)
                .background(Color(nsColor: theme.palette.control), in: Circle())
        }.help(value < 0 ? "上一张" : "下一张")
    }
}
