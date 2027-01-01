import SwiftUI

/// Decorative session art is stable for the visible conversation ID.
struct SessionArtwork: View {
    private let index: Int

    init(conversation: String) {
        var hash: UInt32 = 2166136261
        for byte in conversation.utf8 {
            hash = (hash ^ UInt32(byte)) &* 16777619
        }
        index = Int(hash % UInt32(Self.images.count))
    }

    var body: some View {
        Group {
            if let art = Self.images[index] {
                Image(nsImage: art).resizable().scaledToFit()
            } else {
                Image(systemName: "bubble.left").font(.system(size: 15, weight: .regular))
            }
        }
        .frame(width: 25, height: 25)
        .accessibilityHidden(true)
    }

    private static let images: [NSImage?] = [
        """
        <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><defs><linearGradient id="peach" x2=".75" y2="1"><stop stop-color="#ffe2b7"/><stop offset=".5" stop-color="#ffb681"/><stop offset="1" stop-color="#d67952"/></linearGradient></defs><g class="clockCase" transform="rotate(-7 24 24)">
        <path d="m13 38-2 4m24-4 2 4" stroke="#85746f" stroke-width="4" stroke-linecap="round"/>
        <path fill="url(#peach)" stroke="#d69877" stroke-width=".7" d="M4 18A10.6 10.6 0 0 1 20 5ZM28 5A10.6 10.6 0 0 1 44 18Z"/>
        <circle cx="24" cy="25" r="18.7" fill="url(#peach)" stroke="#cf8466" stroke-width=".8"/><circle cx="24" cy="25" r="15.7" fill="#bd7456"/>
        <circle cx="24" cy="25.4" r="14.8" fill="#fffaf1"/>
        <path d="M24 13v1.5M24 36v1.5M12 25h1.5m21 0H36" stroke="#c3ae95" stroke-width="2" stroke-linecap="round"/>
        <path d="M24 25l6 3" stroke="#65504b" stroke-width="3.1" stroke-linecap="round"/>
        <path class="hand" d="M24 25V15.8" stroke="#493f43" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="24" cy="25" r="2.4" fill="#f0956e"/>
        <path d="M13 12Q17 7 28 8" fill="none" stroke="#fff8" stroke-width="1.6" stroke-linecap="round"/></g></svg>
        """,
        """
        <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><defs><linearGradient id="skyGlass" x2=".7" y2=".85"><stop stop-color="#a2d9ec"/><stop offset="1" stop-color="#709de9"/></linearGradient><radialGradient id="mini-milk" cx=".36" cy=".19" r=".82" fx=".26" fy=".11"><stop stop-color="#ffffff"/><stop offset=".64" stop-color="#f7f4ed"/><stop offset=".89" stop-color="#f7f4ed"/><stop offset="1" stop-color="#cccbc7"/></radialGradient></defs><g transform="rotate(5 24 24)"><rect x="5" y="6" width="38" height="37" rx="7" fill="#b6bfc8"/>
        <rect x="4" y="4" width="39" height="37.8" rx="7" fill="url(#mini-milk)" stroke="#bbc2c9" stroke-width=".6"/>
        <rect x="7" y="7" width="33" height="31.5" rx="5" fill="url(#skyGlass)"/>
        <circle cx="29.5" cy="14" r="4.6" fill="#fff2b0"/><path d="M7 23Q13 14 20 19T40 21V30H7Z" fill="#72a391"/>
        <path d="M7 29Q13 22 21 26T40 24V34Q40 39 35 39H12Q7 39 7 34Z" fill="url(#skyGlass)"/>
        <path d="M7 30Q14 28 19 32T40 30V34Q40 39 35 39H12Q7 39 7 34Z" fill="#6db8bf"/>
        <path d="M16 29h12l-3 2.5h-6Z" fill="#87655a"/><path d="M22 20v8h-6Z" fill="#fff"/></g></svg>
        """,
        """
        <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><defs><linearGradient id="greenGlass" x2="1" y2=".9"><stop stop-color="#b2dec2"/><stop offset=".56" stop-color="#71ba9d"/><stop offset="1" stop-color="#428d85"/></linearGradient><linearGradient id="leafPaper" x2=".45" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#eff4ea"/></linearGradient><linearGradient id="silver" x2="0" y2="1"><stop stop-color="#d2d8de"/><stop offset=".47" stop-color="#fff"/><stop offset="1" stop-color="#acb4be"/></linearGradient><radialGradient id="mini-yolk" cx=".36" cy=".19" r=".82" fx=".26" fy=".11"><stop stop-color="#fff5ae"/><stop offset=".64" stop-color="#ffd44d"/><stop offset=".89" stop-color="#ffd44d"/><stop offset="1" stop-color="#dd901c"/></radialGradient></defs><g transform="rotate(-6 24 24)">
        <rect x="7" y="5" width="34" height="39" rx="6.5" fill="#528b77"/>
        <rect x="7" y="4" width="34" height="38" rx="6.2" fill="url(#greenGlass)"/>
        <rect x="10.5" y="8" width="27" height="31" rx="3" fill="url(#leafPaper)"/>
        <rect x="16" y="4" width="16" height="7" rx="2" fill="url(#silver)" stroke="#bfc3c8" stroke-width=".8"/>
        <rect x="21" y="2" width="6" height="4" rx="1.5" fill="#c9d2db"/>
        <path d="M15 18h16M15 23h13M15 28h15M15 33h9" stroke="#81a58f" stroke-width="2.25" stroke-linecap="round"/>
        <path fill="url(#mini-yolk)" d="m27 34 12-17q2.6-3 5.6 3L32 37Z"/><path d="m27 34-1 6 6-3" fill="#9d7560"/></g></svg>
        """
    ].map { data in NSImage(data: Data(data.utf8)) }
}
