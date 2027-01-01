import AppKit

extension Workspace {
    func placeWorkspace() {
        let width = bounds.width, floor = bounds.height
        if narrow != wasNarrow {
            wasNarrow = narrow
            overlay = false
            previewSidebar(showSidebar ? 1 : 0)
            syncNavigation()
        }
        backdrop.frame = bounds
        status.place(0, floor, width, 0)
        if !changingSpace && !fullScreen && titleTravel == 0, let window, !window.styleMask.contains(.fullScreen) {
            lightsEdge = TitleStrip.lightsEdge(in: window)
        }

        let fixed: CGFloat = narrow ? 0 : DesktopMetrics.railWidth
        let list = narrow ? DesktopMetrics.sidebarMin : divider.width(reserving: profileInset)
        let left = fixed + (narrow ? 0 : (list * side).rounded())
        let beforeContent = width - left - profileInset
        let drawerHeight = max(66, chatHeader(width: beforeContent).bottom)
        let inset = content?.position(left: left, rail: narrow ? 0 : fixed + list, width: beforeContent,
                                      bottom: floor, progress: exposure, zoomLevel: enlargement,
                                      fixedRail: fixed, top: drawerHeight) ?? 0
        let area = beforeContent - inset
        keepFloatingProfile(in: area)
        placeNavigation(list: list, floor: floor, chat: NSRect(x: left, y: 0, width: area, height: floor))
        protectControls()
        previewFocus.restoreIfReady(in: self)
        let regular = min(768, max(0, area - 32))
        let first = min(DesktopMetrics.messageWidth, max(0, area - (narrow ? 32 : 48)))
        let column = (regular + (first - regular) * welcome).rounded()
        let origin = (left + (area - column) / 2).rounded()
        let header = chatHeader(width: area)
        let leading = narrow ? 8 + max(0, lightsEdge - 3) * (1 - titleTravel) : 0
        let dockCover = inspectorFloats ? 0 : drawer
        let normalTop = max(header.bottom, DesktopMetrics.conversationTop(floor))
        let dockedTop = min(103, max(78, (floor * 0.11).rounded()))
        let top = state.welcome ? titleHeight : normalTop + (dockedTop - normalTop) * dockCover
        strip.position(area: CGRect(x: left, y: 0, width: area, height: titleHeight), leading: leading,
                       reserved: state.welcome ? 0 : header.width, running: editor.interruptible && editor.send.isEnabled,
                       washHeight: min(122, top))
        setTranscriptTarget(current: column, fixed: fixed)
        error.place(left + 16, top, area - 32, 38)
        let head = top + (error.isHidden ? 0 : 48)
        let home = WelcomeLayout(height: bounds.height, top: titleHeight, floor: floor,
                                 notice: card.notice, shelf: editor.attachments.height,
                                 minimumPickerBottom: titleHeight + Completions.welcomeReserve)
        placeConversation(x: origin, width: column, head: head, floor: floor, home: home)
        placePortrait(center: editor.frame.midX, head: head, header: header, home: home)
    }

    private func placeNavigation(list: CGFloat, floor: CGFloat, chat: NSRect) {
        let railWidth = DesktopMetrics.railWidth
        let full = railWidth + list
        let edge = narrow ? (full * side).rounded() : railWidth + (list * side).rounded()
        rail.isHidden = narrow && edge == 0
        rail.portraitTop = lightsEdge == 0 && !changingSpace ? 26 : (36 - 10 * titleTravel).rounded()
        rail.place(narrow ? edge - full : 0, 0, railWidth, floor)
        sidebar.isHidden = narrow ? edge == 0 : edge == railWidth
        sidebar.place(edge - list, 0, list, floor)
        divider.isHidden = narrow
        divider.place(edge - 8, 60, 16, floor - 68)
        divider.refresh()
        let visible = (drawer * 360).rounded()
        let popupWidth = max(0, min(444, chat.width - 32))
        let popup = NSRect(x: chat.midX - popupWidth / 2,
                           y: 16 - 6 * (1 - drawer), width: popupWidth, height: max(0, floor - 32))
        let dock = NSRect(x: bounds.width - visible, y: 0, width: 360, height: floor)
        inspector.position(frame: inspectorFloats ? popup : dock, floating: inspectorFloats,
                           alpha: inspectorFloats ? drawer : min(1, drawer * 4))
        inspector.isHidden = drawer == 0 && !showInspector
        scrim(veil, visible: coverLeft, amount: side)
        scrim(profileVeil, visible: coverRight || profileIsFloating, amount: drawer)
        if profileIsFloating {
            profileVeil.frame = chat
            let canvas = look.palette.stock
            profileVeil.layer?.backgroundColor = canvas.withAlphaComponent((look.isDark ? 0.69 : 0.67) * drawer).cgColor
        }
        let covered = shielded || content?.coversInput == true
        card.setAccessibilityHidden(covered || coveringContent)
        for view: NSView in [transcript, connectionLine, greeting, starters, editor, outbox, error, completions] {
            if view.isAccessibilityHidden() != covered { view.setAccessibilityHidden(covered) }
        }
        for view: NSView in [strip, nameplate, status] {
            if view.isAccessibilityHidden() != shielded { view.setAccessibilityHidden(shielded) }
        }
        if cat.isAccessibilityHidden() { cat.setAccessibilityHidden(false) }
        for view: NSView in [rail, sidebar, divider] {
            if view.isAccessibilityHidden() != coverRight { view.setAccessibilityHidden(coverRight) }
        }
    }

    private func scrim(_ button: NSButton, visible: Bool, amount: CGFloat) {
        button.isHidden = !visible
        guard visible else { return }
        button.frame = bounds
        let color = look.palette.scrim
        button.layer?.backgroundColor = color.withAlphaComponent(color.alphaComponent * amount).cgColor
    }

    /// During a slide TextKit lays out the destination width once. Direct
    /// pointer drags have no predicted destination, so follow each sample.
    private func setTranscriptTarget(current: CGFloat, fixed: CGFloat) {
        guard !state.welcome && !divider.dragging else { transcript.panelTarget = nil; return }
        let right: CGFloat = showInspector && !inspectorFloats && bounds.width >= 1140 ? 360 : 0
        let list: CGFloat = !narrow && showSidebar ? divider.width(reserving: right) : 0
        let settled = bounds.width - fixed - list - right
        let inset = content?.settledInset(in: settled, available: bounds.width - fixed) ?? 0
        let target = min(768, max(0, settled - inset - 32)).rounded()
        transcript.panelTarget = target == current ? nil : max(0, target - 2 * DesktopMetrics.transcriptSideInset)
    }

    private func placeConversation(x: CGFloat, width: CGFloat, head: CGFloat, floor: CGFloat, home: WelcomeLayout) {
        let notice = card.notice
        let reserve = completions.isHidden ? 0 : completions.minimumHeight + Completions.editorGap
        let base = Composer.conversationHeight(floor) + editor.attachments.height
        let bottom = floor - (bounds.height < 560 ? 9 : 16)
        editor.limit = state.welcome ? home.limit : max(base, bottom - head - notice - max(65, reserve))
        let draft = min(editor.limit, draftHeight)
        let dock = bottom - draft
        let ceiling = head + (state.welcome ? 0 : notice)
        let y = max(ceiling, dock + (home.trayTop - dock) * welcome)
        editor.place(x, y, width, draft)
        let startersY = editor.frame.maxY + home.starterGap
        starters.isHidden = !state.welcome || !editor.addFile.isEnabled || notice > 0 ||
            startersY + 36 > floor || (bounds.height < 496 && width < 520)
        if !starters.isHidden {
            starters.alphaValue = max(0, welcome * 2 - 1)
            starters.place(x, startersY, width, 36)
        }
        let dockFrame = editor.frame
        quickPicker?.needsLayout = true
        status.overlay?.needsLayout = true
        settingsPanel?.needsLayout = true
        composerPopup?.needsLayout = true
        completions.present(suggestions)
        let spare = max(0, editor.frame.minY - ceiling - reserve)
        let artwork = state.welcome ? min(home.diameter + WelcomeLayout.popupGap, spare) : 0
        completions.position(ceiling: ceiling + artwork)
        let atTop = card.state == .locked
        let promptY = state.welcome ? editor.frame.maxY + 8 : atTop ? head :
            (completions.isHidden ? dockFrame.minY : completions.frame.minY) - notice
        card.position(x: x, y: promptY, width: width)
        for layer: NSView in [outbox, connectionLine] { layer.alphaValue = completions.isHidden ? 1 : 0 }
        let queue = outbox.position(at: dockFrame, ceiling: head + notice + 46)
        let progress: CGFloat = connectionLine.isHidden ? 0 : 26
        connectionLine.place(x, dockFrame.minY - queue - (atTop ? 0 : notice) - progress - 4, width, progress)
        let inset = DesktopMetrics.transcriptSideInset
        transcript.place(x + inset, head + (atTop ? notice : 0), width - 2 * inset,
                         dockFrame.minY - queue - notice - head - progress - 9)
    }

    private struct Header {
        let diameter, width, bottom, nameWidth, nameHeight: CGFloat
        let horizontal: Bool
    }

    private func chatHeader(width: CGFloat) -> Header {
        let short = bounds.height < 560
        let horizontal = short || width < 400
        let diameter: CGFloat = short ? 40 : horizontal ? 48 : 56
        let nameWidth = horizontal ? min(nameplate.nameWidth, max(76, width * 0.40)) : nameplate.nameWidth
        let nameHeight: CGFloat = nameplate.hasStage ? (short ? 40 : 46) : 30
        return Header(diameter: diameter, width: horizontal ? diameter + 6 + nameWidth : nameWidth,
                      bottom: horizontal ? titleHeight : 12 + diameter + nameHeight,
                      nameWidth: nameWidth, nameHeight: nameHeight, horizontal: horizontal)
    }

    private func placePortrait(center: CGFloat, head: CGFloat, header: Header, home: WelcomeLayout) {
        let chatX = header.horizontal ? center - header.width / 2 : center - header.diameter / 2
        let chatY: CGFloat = header.horizontal ? (titleHeight - header.diameter) / 2 : 12
        let chatLabelX = header.horizontal ? chatX + header.diameter + 6 : center - header.nameWidth / 2
        let chatLabelY = header.horizontal ? (titleHeight - header.nameHeight) / 2 : chatY + header.diameter - 4

        let canGreet = completions.isHidden && home.trayTop - head >= home.diameter + home.headingGap
        let gap = canGreet ? home.headingGap : WelcomeLayout.popupGap
        let next = completions.isHidden ? home.trayTop : completions.frame.minY
        let minY = state.welcome ? head : titleHeight
        let available = max(0, next - gap - minY)
        let diameter = min(home.diameter, available)
        let top = next - gap - diameter
        let size = header.diameter + (diameter - header.diameter) * welcome
        let x = chatX + (center - diameter / 2 - chatX) * welcome
        let chat = NSRect(x: x, y: chatY + (top - chatY) * welcome, width: size, height: size)
        placeSinglePortrait(chat, nameplateBox: NSRect(x: chatLabelX, y: chatLabelY,
                                                      width: header.nameWidth, height: header.nameHeight))

        greeting.alphaValue = canGreet ? max(0, welcome * 2 - 1) : 0
        greeting.isHidden = greeting.alphaValue == 0
        if !greeting.isHidden {
            if greeting.font?.pointSize != home.headingSize {
                greeting.font = look.font(.panelTitle, size: home.headingSize)
            }
            greeting.placeLine(x: editor.frame.minX, centerY: next - gap / 2 - 2, width: editor.frame.width)
        }
    }

    private func placeSinglePortrait(_ chat: NSRect, nameplateBox: NSRect) {
        let preview = content?.portraitCover ?? 0
        let railFraction = max(preview, coverLeft ? side : 0)
        let compactX = max(14, lightsEdge + 8)
        let parked = rail.isHidden
            ? NSRect(x: compactX, y: 7, width: 32, height: 32)
            : rail.portraitFrame.offsetBy(dx: rail.frame.minX, dy: rail.frame.minY)
        let profile = inspector.profilePortraitFrame
        let inProfile = profile.offsetBy(
            dx: inspectorFloats ? inspector.frame.minX : bounds.width - 360, dy: inspector.frame.minY)
        let inside = mix(mix(chat, toward: parked, fraction: railFraction), toward: inProfile, fraction: drawer)
        cat.place(inside.minX, inside.minY, inside.width, inside.height)
        cat.isHidden = inside.width <= 0

        let nameAlpha = max(0, 1 - welcome * 2) * (1 - drawer) * (1 - railFraction)
        nameplate.place(nameplateBox.minX, nameplateBox.minY, nameplateBox.width, nameplateBox.height)
        nameplate.alphaValue = nameAlpha
        nameplate.isHidden = nameAlpha < 0.015
        cat.headerProgress = nameAlpha
        portraitShadow.isHidden = cat.isHidden || nameplate.isHidden
        if !portraitShadow.isHidden {
            portraitShadow.frame = cat.frame
            portraitShadow.alphaValue = nameAlpha
        }

        let edit = inspector.profileEdit
        edit.isHidden = drawer < 0.82 || !showInspector || inspector.isHidden
        if !edit.isHidden {
            let local = inspector.profileEditFrame
            let scale = inside.width / profile.width
            edit.place(inside.midX + (local.midX - profile.midX) * scale - local.width / 2,
                       inside.midY + (local.midY - profile.midY) * scale - local.height / 2,
                       local.width, local.height)
            edit.alphaValue = min(1, (drawer - 0.82) / 0.18)
        }
    }

    private func mix(_ source: NSRect, toward target: NSRect, fraction: CGFloat) -> NSRect {
        NSRect(x: source.minX + (target.minX - source.minX) * fraction,
               y: source.minY + (target.minY - source.minY) * fraction,
               width: source.width + (target.width - source.width) * fraction,
               height: source.height + (target.height - source.height) * fraction)
    }

}
