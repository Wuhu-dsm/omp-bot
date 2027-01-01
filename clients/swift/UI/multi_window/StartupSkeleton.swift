import SwiftUI

/// The placeholder follows the same columns as the workspace. It contains
/// no message data, actionable controls, picker titles or inferred permissions.
struct StartupGeometry {
    let tray: CGRect
    let side: CGFloat
    let shapes: Path

    @MainActor
    init(_ size: CGSize, restoring: Bool) {
        let rail = DesktopMetrics.railWidth, list = DesktopMetrics.sidebarMin
        let narrow = DesktopMetrics.narrow(size.width)
        let bottom = size.height
        let top = DesktopMetrics.titleHeight(size.height)
        let left = narrow ? 0 : rail + list
        side = left
        let available = max(0, size.width - left)
        let width = restoring ? min(768, max(0, available - 32)) :
            min(DesktopMetrics.messageWidth, max(0, available - (narrow ? 32 : 48)))
        let x = (left + (available - width) / 2).rounded()
        var blocks = Path()
        func block(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat = 4) {
            let frame = CGRect(x: x, y: y, width: w, height: h)
            if w == h && r == w / 2 { blocks.addEllipse(in: frame) }
            else { blocks.addRoundedRect(in: frame, cornerSize: CGSize(width: r, height: r)) }
        }
        if !narrow {
            let compact = bottom < 630
            let step: CGFloat = compact ? 50 : 58
            let last = bottom - 56
            let first = bottom / 2 - step - 22
            block(rail / 2 - 22, first, 44, 44, 22)
            for index in 1...2 { block(rail / 2 - 12, first + 10 + step * CGFloat(index), 24, 24) }
            block(rail / 2 - 12, last - (compact ? 48 : 56) + 10, 24, 24)
            block(rail / 2 - 12, last + 10, 24, 24)
            block(rail + 12, 12, list - 60, 36, 18)
            for (index, fraction) in [0.66, 0.52, 0.74].enumerated() {
                block(rail + 24, 70 + CGFloat(index) * 36, (list - 24) * CGFloat(fraction), 14)
            }
        }

        if restoring {
            let height = Composer.conversationHeight(size.height)
            let y = bottom - (size.height < 560 ? 9 : 16) - height
            tray = CGRect(x: x, y: y, width: width, height: height)
            for (index, factor) in [CGFloat(1) / 3, 0.5, 0.4].enumerated() {
                block(x + 24, y - 96 + CGFloat(index) * 28, max(0, width - 48) * factor, 16)
            }
        } else {
            let home = WelcomeLayout(height: size.height, top: top, floor: bottom, notice: 0, shelf: 0,
                                     minimumPickerBottom: top + Completions.welcomeReserve)
            let y = home.trayTop
            let center = x + width / 2
            let showTitle = y - top >= home.diameter + home.headingGap
            let gap = showTitle ? home.headingGap : WelcomeLayout.popupGap
            let diameter = min(home.diameter, max(0, y - gap - top))
            block(center - diameter / 2, y - gap - diameter, diameter, diameter, diameter / 2)
            if showTitle { block(center - 96, y - gap / 2 - 12, 192, 20, 10) }
            let leading = left + (narrow ? 136 : 56)
            block(leading, (top - 14) / 2, min(162, max(0, size.width - leading - 48)), 14, 7)
            tray = CGRect(x: x, y: y, width: width, height: Composer.mainHeight)
        }
        shapes = blocks
    }
}

struct StartupSkeleton: View {
    let look: DesktopAppearance
    let restoring: Bool
    let animate: Bool
    private final class Pulse: ObservableObject {
        @Published var dimmed = false
    }
    @StateObject private var pulse = Pulse()

    var body: some View {
        let p = look.palette
        let motion = Animation.timingCurve(0.4, 0, 0.6, 1, duration: 1).repeatForever()
        GeometryReader { area in
            let positions = StartupGeometry(area.size, restoring: restoring)
            let tray = positions.tray
            if positions.side > 0 {
                ForEach([DesktopMetrics.railWidth, positions.side], id: \.self) { x in
                    Color(nsColor: p.line).frame(width: 1).offset(x: x - 1)
                }
            }
            positions.shapes.fill(Color(nsColor: p.ink))
                .opacity((p.highContrast ? 0.12 : 0.04) * (pulse.dimmed ? 0.5 : 1))
            DesktopSurface(palette: p, role: .composer, radius: DesktopMetrics.trayRadius)
                .frame(width: tray.width, height: tray.height)
                .desktopTrayShadow(palette: p)
                .overlay(alignment: .topLeading) {
                    Capsule().fill(Color(nsColor: p.ink).opacity(0.06)).frame(width: 104, height: 12)
                        .padding(.top, 23).padding(.leading, 21)
                }
                .overlay(alignment: .bottom) {
                    HStack(spacing: 8) {
                        NianGaoSymbol(.plus, look, size: 18).foregroundStyle(Color(nsColor: p.secondary))
                            .frame(width: 32, height: 32)
                        Capsule().frame(width: 64, height: 12)
                        Spacer(minLength: 0)
                        Capsule().frame(width: 44, height: 12)
                        Circle().frame(width: 16, height: 16).padding(.horizontal, 4)
                        Capsule().frame(width: 12, height: 20).padding(.horizontal, 4)
                        Circle().frame(width: 32, height: 32)
                    }
                    .foregroundStyle(Color(nsColor: p.dark ? p.stock : p.ink).opacity(p.dark ? 0.23 : 0.08))
                    .opacity(pulse.dimmed ? 0.5 : 1)
                    .padding(13)
                }
                .position(x: tray.midX, y: tray.midY)
        }
        .onAppear {
            guard animate else { return }
            withAnimation(motion) { pulse.dimmed = true }
        }
    }
}
