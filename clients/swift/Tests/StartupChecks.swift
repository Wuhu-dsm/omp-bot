import AppKit
import OmpClient
import SwiftUI

@MainActor
private func isolatedStartup(_ client: ChatWindow) -> Bool {
    client.window.contentView != nil && client.window.contentView !== client.body &&
        client.body.window == nil && client.window.firstResponder !== client.body.editor.input &&
        client.window.initialFirstResponder !== client.body.editor.input
}

@MainActor
func checkStartupChrome(root: URL, assets: URL) async throws {
    func make(_ prepare: @escaping () async throws -> Void) throws -> ChatWindow {
        let prefs = DesktopDefaults(root: root)
        let look = try DesktopAppearance(directory: assets, defaults: prefs)
        return ChatWindow(look: look, root: root, defaults: prefs, workspace: root.appendingPathComponent("workspace"),
                          branch: "", prepare: prepare)
    }
    let failed = try make { throw ClientError.incompatible }
    defer { failed.window.close() }
    try checkStartupArtwork(failed.body.look)
    try check(isolatedStartup(failed), "unconnected workspace exposed before launch")
    failed.begin()
    try await wait { failed.window.contentView === failed.body && !failed.body.error.isHidden }
    try check(failed.body.error.text.stringValue.contains("不兼容") && !failed.body.state.loading &&
              !failed.body.editor.send.isEnabled, "failure hidden by startup or left composer enabled")

    // Starting the service process does not mean it has completed the handshake.
    var prepared = false, sawConnect = false, earlySkeleton = false
    let offline = try make { prepared = true }
    let update = offline.session.onChange
    offline.session.onChange = { [weak offline] in
        update?()
        guard let offline, prepared, offline.session.service == nil,
              let artwork = offline.window.contentView as? StartupHost else { return }
        sawConnect = true
        if artwork.rootView.restoring != nil { earlySkeleton = true }
    }
    offline.begin()
    try await wait { offline.window.contentView === offline.body && !offline.body.error.isHidden }
    offline.window.close()
    try check(sawConnect && !earlySkeleton, "skeleton shown before connection handshake")

    var entered = false, released = false
    let cancelled = try make {
        entered = true
        try await wait { released }
    }
    let pending = Task { try await cancelled.open() }
    try await wait { entered }
    let isolated = isolatedStartup(cancelled)
    cancelled.window.close()
    released = true
    try await pending.value
    try check(isolated && !cancelled.session.connected && cancelled.body.window == nil,
              "closing the launch view opened the workspace")
}

@MainActor
func checkWindowLaunch(_ client: ChatWindow) async throws {
    let render = client.session.onChange
    var observed = false, exposed = false
    client.session.onChange = { [weak client] in
        render?()
        guard let client, client.session.service != nil, client.body.state.loading else { return }
        observed = true
        if !isolatedStartup(client) || client.session.focused || client.body.state.canSend { exposed = true }
    }
    defer { client.session.onChange = render }
    try await client.open()
    try check(observed && !exposed, "workspace exposed during session or shortcut restoration")
    try check(client.window.contentView === client.body && !client.body.state.loading &&
              client.session.connected && client.body.editor.modelReady, "workspace appeared before model restoration")
    if client.session.selection != nil {
        try check(client.session.historyReady && client.window.firstResponder !== client.body.editor.input,
                  "restored conversation activated an incomplete draft")
    }
}

@MainActor
private func checkStartupArtwork(_ look: DesktopAppearance) throws {
    let previous = look.savedOptions.theme
    defer {
        look.setTheme(previous.mode)
        if look.motion != previous.motion { look.toggleMotion() }
    }
    if look.motion { look.toggleMotion() }
    for theme in [DesktopTheme.Mode.light, .dark] {
        look.setTheme(theme)
        let ring = StartupArtwork(look: look).frame(width: 128, height: 128)
        let renderer = ImageRenderer(content: ring)
        renderer.scale = 1
        guard let image = renderer.cgImage else { throw InspectionFailure("no startup ring") }
        let pixels = try Pixels(image)
        try check(pixels.width == 128 && pixels.height == 128, "ring does not fit launch window")
        let blue = pixels.count { pixels.bytes[$0] < 40 && pixels.bytes[$0 + 2] > 195 }
        try check((950...1350).contains(blue), "missing or oversized launch arc")
        let background = Int(pixels.bytes[0])
        try check(abs(background - (theme == .dark ? 24 : 252)) <= 2, "incorrect startup canvas")
        try check(pixels.bytes[4 * (64 * 128 + 64)] == pixels.bytes[0], "filled launch arc")
    }
    let narrow = StartupGeometry(CGSize(width: 640, height: 480), restoring: true)
    let wide = StartupGeometry(CGSize(width: 1280, height: 820), restoring: true)
    let welcome = StartupGeometry(CGSize(width: 1280, height: 820), restoring: false)
    try check(narrow.side == 0 && narrow.tray == CGRect(x: 16, y: 387, width: 608, height: 84),
              "compact skeleton clipped by sidebar or footer")
    try check(wide.side == 320 && wide.tray == CGRect(x: 416, y: 692, width: 768, height: 112),
              "conversation skeleton drifted from input")
    try check(welcome.tray.midX == wide.tray.midX && welcome.tray.size == CGSize(width: 720, height: 112) &&
              welcome.tray.maxY < wide.tray.minY, "welcome skeleton uses history layout")
    try check(welcome.shapes.contains(CGPoint(x: welcome.side + 88, y: 30)) &&
              !welcome.shapes.contains(CGPoint(x: welcome.tray.midX, y: welcome.tray.minY - 12)),
              "welcome skeleton left the workspace group above the draft or omitted it from the title")
    for (index, width) in [240, 360, 288].enumerated() {
        let y = wide.tray.minY - 88 + CGFloat(index) * 28
        let end = wide.tray.minX + 24 + CGFloat(width)
        try check(wide.shapes.contains(CGPoint(x: end - 1, y: y)) &&
                  !wide.shapes.contains(CGPoint(x: end + 1, y: y)), "history skeleton line \(index)")
    }
}
