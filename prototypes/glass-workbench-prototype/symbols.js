/** 对页图形只标识工作区和发言者。共用矢量轮廓，缩小后减去文件细节。 */
export function setupSymbols() {
  document.body.insertAdjacentHTML('afterbegin', `<svg width="0" height="0" aria-hidden="true" style="position:absolute"><defs>
    <linearGradient id="lapis" x1=".16" y1="0" x2=".8" y2="1">
      <stop stop-color="#62edff"/><stop offset=".36" stop-color="#168cff"/><stop offset=".78" stop-color="#1446e7"/><stop offset="1" stop-color="#293ae3"/>
    </linearGradient>
    <linearGradient id="crystal" x1=".24" y1=".04" x2=".7" y2="1">
      <stop stop-color="#fff"/><stop offset=".27" stop-color="#e4ffff"/><stop offset=".68" stop-color="#87edff"/><stop offset="1" stop-color="#15a4fa"/>
    </linearGradient>
    <linearGradient id="iceEdge" x1="0" y1="0" x2=".84" y2="1">
      <stop stop-color="#fff"/><stop offset=".29" stop-color="#a4f6ff"/><stop offset=".52" stop-color="#a6d6ff" stop-opacity=".2"/><stop offset=".86" stop-color="#8cd5ff"/><stop offset="1" stop-color="#fff"/>
    </linearGradient>
    <symbol id="folio" viewBox="0 0 48 48">
      <rect x="1" y="1" width="46" height="46" rx="14" fill="url(#lapis)"/>
      <path d="M2 26Q24 17 30 2H16Q2 2 2 16Z" fill="white" opacity=".14"/>
      <path d="M12 14Q12 11 15 12L21 15Q23 16 23 19V36L14 32Q12 31 12 29Z" fill="#063cac" opacity=".6" transform="translate(0 2)"/>
      <path d="M12 14Q12 11 15 12L21 15Q23 16 23 19V36L14 32Q12 31 12 29Z" fill="url(#crystal)" stroke="white" stroke-opacity=".73"/>
      <path d="M25 36V19Q25 16 28 14L34 11Q37 10 37 13V29Q37 31 35 32Z" fill="white"/>
      <path d="M26 35L34 25Q36 22 37 17V29Q37 31 35 32Z" fill="url(#crystal)"/>
      <rect x="1.65" y="1.65" width="44.7" height="44.7" rx="13.35" fill="none" stroke="url(#iceEdge)" stroke-width="1.3"/>
    </symbol>
    <linearGradient id="folderBack" x2=".18" y2="1"><stop stop-color="#7ff7ff"/><stop offset=".23" stop-color="#17bafa"/><stop offset=".72" stop-color="#3159f4"/><stop offset="1" stop-color="#19299f"/></linearGradient>
    <linearGradient id="leaf" x1=".5" y1="0" x2=".56" y2=".68"><stop stop-color="white"/><stop offset=".27" stop-color="#d6efff"/><stop offset="1" stop-color="#449fff"/></linearGradient>
    <linearGradient id="lip" x1=".2" y1="0" x2=".5" y2="1"><stop stop-color="#a2fcff" stop-opacity=".94"/><stop offset=".12" stop-color="#57d2ff" stop-opacity=".8"/><stop offset=".57" stop-color="#168bff" stop-opacity=".93"/><stop offset=".85" stop-color="#1a65fc"/><stop offset="1" stop-color="#3d8dff"/></linearGradient>
    <radialGradient id="corner" cx=".02" cy=".8" r=".96"><stop stop-color="#76fff8" stop-opacity=".79"/><stop offset=".73" stop-color="#70e3ff" stop-opacity="0"/><stop offset="1" stop-color="#3944fb" stop-opacity=".35"/></radialGradient>
    <linearGradient id="bevel" x1="0" y1="0" x2="0" y2="1"><stop stop-color="white"/><stop offset=".12" stop-color="#fff" stop-opacity=".4"/><stop offset=".63" stop-color="#005dcc" stop-opacity=".19"/><stop offset="1" stop-color="#b4fcff" stop-opacity=".86"/></linearGradient>
    <path id="folderLip" d="M9 47Q8 35 20 35H103Q114 35 112 47L107.5 78Q106 89 94 89H25Q14 89 13 78Z"/>
    <symbol id="projectFolder" viewBox="0 0 120 104">
      <path d="M11 78L8 24Q7 11 20 11H40Q45 11 49 15L55 20H97Q109 20 109 31L108 77Q107 91 94 91H25Q12 91 11 78Z" fill="url(#folderBack)" stroke="url(#iceEdge)" stroke-width="1.3"/>
      <path d="M10 30L10 23Q10 13 20 13H40Q44 13 49 17L54 21" fill="none" stroke="#fff" opacity=".72" stroke-width="1.3"/>
      <rect x="20" y="22" width="78" height="54" rx="7" fill="#0d73e0" transform="rotate(-7 59 45)"/>
      <rect x="19" y="20" width="79" height="54" rx="7" fill="url(#leaf)" stroke="white" transform="rotate(-7 59 45)"/>
      <rect x="17" y="27" width="86" height="54" rx="7" fill="#4f93ee" transform="rotate(2 60 51)"/>
      <rect x="17" y="25" width="86" height="54" rx="7" fill="url(#leaf)" stroke="white" transform="rotate(2 60 51)"/>
      <use href="#folderLip" transform="translate(0 2)" fill="#1647d2"/>
      <use href="#folderLip" fill="url(#lip)"/>
      <use href="#folderLip" fill="url(#corner)" stroke="url(#iceEdge)" stroke-width="1.6"/>
      <use href="#folderLip" transform="translate(1.8 1.9) scale(.97)" fill="none" stroke="url(#bevel)" stroke-width="1.5"/>
      <path d="M11 47Q10 37 22 37H102Q111 37 110 45C83 59 48 62 15 77Z" fill="white" opacity=".13"/>
      <path d="M49 57L42 63L49 69M71 57L78 63L71 69M63 53L57 73" stroke="#0056ce" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round" opacity=".42" fill="none"/>
      <path d="M49 56L42 62L49 68M71 56L78 62L71 68M63 52L57 72" stroke="white" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" fill="none"/>
    </symbol>
  </defs></svg>`);
}

/** 品牌图形不重复朗读周围已有的名称。 */
export const mark = '<svg class="folio" viewBox="0 0 48 48" aria-hidden="true"><use href="#folio"/></svg>';
/** 文件夹是可切换的项目入口。 */
export const folder = '<svg class="folder-art" viewBox="0 0 120 104" aria-hidden="true"><use href="#projectFolder"/></svg>';
