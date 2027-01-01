import AppKit

extension Workspace {
    func placeWorkspace() {
        let width = bounds.width, floor = bounds.height - DesktopMetrics.footer
        if narrow != wasNarrow {
            wasNarrow = narrow
            overlay = false
            previewSidebar(showSidebar ? 1 : 0)
            syncNavigation()
        }
        backdrop.frame = bounds
        status.place(0, floor, width, DesktopMetrics.footer)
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
        placeNavigation(list: list, floor: floor)
        protectControls()
        let area = beforeContent - inset
        let regular = min(768, max(0, area - 32))
        let first = min(DesktopMetrics.messageWidth, max(0, area - (narrow ? 32 : 48)))
        let column = (regular + (first - regular) * welcome).rounded()
        let origin = (left + (area - column) / 2).rounded()
        let header = chatHeader(width: area)
        let leading = narrow ? 8 + max(0, lightsEdge - 3) * (1 - titleTravel) : 0
        strip.position(area: CGRect(x: left, y: 0, width: area, height: titleHeight), leading: leading,
                       narrow: narrow, reserved: state.welcome ? 0 : header.width)
        setTranscriptTarget(current: column, fixed: fixed)
        let top = state.welcome ? titleHeight : header.bottom
        error.place(left + 16, top, area - 32, 38)
        let head = top + (error.isHidden ? 0 : 48)
        let home = WelcomeLayout(height: bounds.height, top: titleHeight, floor: floor,
                                 notice: card.notice, shelf: editor.attachments.height,
                                 minimumPickerBottom: titleHeight + Completions.welcomeReserve)
        placeConversation(x: origin, width: column, head: head, floor: floor, home: home)
        placePortrait(center: editor.frame.midX, head: head, header: header, home: home)
    }

    private func placeNavigation(list: CGFloat, floor: CGFloat) {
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
        inspector.isHidden = visible == 0
        inspector.place(bounds.width - visible, 0, 360, floor)
        scrim(veil, visible: coverLeft, amount: side)
        scrim(profileVeil, visible: coverRight, amount: drawer)
        let covered = shielded || content?.coversInput == true
        card.setAccessibilityHidden(covered || coveringContent)
        for view: NSView in [transcript, connectionLine, greeting, editor, outbox, error, completions] {
            if view.isAccessibilityHidden() != covered { view.setAccessibilityHidden(covered) }
        }
        for view: NSView in [strip, nameplate, cat, status] {
            if view.isAccessibilityHidden() != shielded { view.setAccessibilityHidden(shielded) }
        }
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
        let right: CGFloat = showInspector && bounds.width >= 1140 ? 360 : 0
        let list: CGFloat = !narrow && showSidebar ? divider.width(reserving: right) : 0
        let settled = bounds.width - fixed - list - right
        let inset = content?.settledInset(in: settled) ?? 0
        let target = min(768, max(0, settled - inset - 32)).rounded()
        transcript.panelTarget = target == current ? nil : target
    }

    private func placeConversation(x: CGFloat, width: CGFloat, head: CGFloat, floor: CGFloat, home: WelcomeLayout) {
        let notice = card.notice
        let reserve = completions.isHidden ? 0 : completions.minimumHeight + Completions.editorGap
        let base = Composer.compactHeight + editor.attachments.height
        let bottom = floor - (bounds.height < 560 ? 9 : 16)
        editor.limit = state.welcome ? home.limit : max(base, bottom - head - notice - max(65, reserve))
        let draft = min(editor.limit, draftHeight)
        let dock = bottom - draft
        let ceiling = head + (state.welcome ? 0 : notice)
        let y = max(ceiling, dock + (home.trayTop - dock) * welcome)
        editor.place(x, y, width, draft)
        quickPicker?.needsLayout = true
        settingsPanel?.needsLayout = true
        composerPopup?.needsLayout = true
        completions.present(suggestions)
        let spare = max(0, editor.frame.minY - ceiling - reserve)
        let artwork = state.welcome ? min(home.diameter + WelcomeLayout.popupGap, spare) : 0
        completions.position(ceiling: ceiling + artwork)
        let atTop = card.state == .locked
        let promptY = state.welcome ? editor.frame.maxY + 8 : atTop ? head :
            (completions.isHidden ? editor.frame.minY : completions.frame.minY) - notice
        card.position(x: x, y: promptY, width: width)
        for layer: NSView in [outbox, connectionLine] { layer.alphaValue = completions.isHidden ? 1 : 0 }
        let queue = outbox.position(at: editor.frame, ceiling: head + notice + 46)
        let progress: CGFloat = connectionLine.isHidden ? 0 : 26
        connectionLine.place(x, editor.frame.minY - queue - (atTop ? 0 : notice) - progress - 4, width, progress)
        transcript.place(x, head + (atTop ? notice : 0), width,
                         editor.frame.minY - queue - notice - head - progress - 9)
    }

    private struct Header {
        let diameter, width, bottom, nameWidth, nameHeight: CGFloat
        let horizontal: Bool
    }

    private func chatHeader(width: CGFloat) -> Header {
        let short = bounds.height < 560
        let horizontal = short || width < 600
        let diameter: CGFloat = short ? 40 : horizontal ? 48 : 56
        let nameWidth: CGFloat = nameplate.waiting ? 76 : 54
        let nameHeight: CGFloat = nameplate.waiting ? (short ? 40 : 46) : 30
        return Header(diameter: diameter, width: horizontal ? diameter + 6 + nameWidth : nameWidth,
                      bottom: horizontal ? titleHeight : 12 + diameter + nameHeight,
                      nameWidth: nameWidth, nameHeight: nameHeight, horizontal: horizontal)
    }

    private func placePortrait(center: CGFloat, head: CGFloat, header: Header, home: WelcomeLayout) {
        let chatX = header.horizontal ? center - header.width / 2 : center - header.diameter / 2
        let chatY: CGFloat = header.horizontal ? (titleHeight - header.diameter) / 2 : 12
        let chatLabelX = header.horizontal ? chatX + header.diameter + 6 : center - header.nameWidth / 2
        let chatLabelY = header.horizontal ? (titleHeight - header.nameHeight) / 2 : chatY + header.diameter - 4
        nameplate.place(chatLabelX, chatLabelY, header.nameWidth, header.nameHeight)
        nameplate.alphaValue = max(0, 1 - welcome * 2)
        nameplate.isHidden = nameplate.alphaValue == 0

        let canGreet = completions.isHidden && home.trayTop - head >= home.diameter + home.headingGap
        let gap = canGreet ? home.headingGap : WelcomeLayout.popupGap
        let next = completions.isHidden ? home.trayTop : completions.frame.minY
        let minY = state.welcome ? head : titleHeight
        let available = max(0, next - gap - minY)
        let diameter = min(home.diameter, available)
        let top = next - gap - diameter
        let size = header.diameter + (diameter - header.diameter) * welcome
        let x = chatX + (center - diameter / 2 - chatX) * welcome
        cat.place(x, chatY + (top - chatY) * welcome, size, size)
        cat.isHidden = size <= 0

        greeting.alphaValue = canGreet ? max(0, welcome * 2 - 1) : 0
        greeting.isHidden = greeting.alphaValue == 0
        if !greeting.isHidden {
            if greeting.font?.pointSize != home.headingSize {
                greeting.font = look.font(.panelTitle, size: home.headingSize)
            }
            greeting.placeLine(x: editor.frame.minX, centerY: home.trayTop - gap / 2 - 2, width: editor.frame.width)
        }
    }
}
