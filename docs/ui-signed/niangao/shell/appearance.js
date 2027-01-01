const fontOptions=all('[data-type-choice]')
function typeface(value){
 root.dataset.type=value
 for(const item of fontOptions)item.setAttribute('aria-pressed',String(item.dataset.typeChoice===value))
 sizeEntry()
 pin()
}
for(const group of all('.seg,#ng-suits'))buildSegment(group)
const transparency=matchMedia('(prefers-reduced-transparency:reduce)')
const moreContrast=matchMedia('(prefers-contrast:more)')
let opaque=options.has('solid')
function transparencySetting(){
 const forced=transparency.matches||moreContrast.matches
 const solid=forced||opaque
 $('solid').disabled=forced
 $('solid').checked=solid
 $('solidNote').hidden=!forced
 root.classList.toggle('solid',solid)
}
transparency.addEventListener('change',transparencySetting)
moreContrast.addEventListener('change',transparencySetting)
$('solid').addEventListener('change',e=>{opaque=e.target.checked;transparencySetting()})
transparencySetting()
const type=options.get('type')
typeface(fontOptions.some(item=>item.dataset.typeChoice===type)?type:'system')
function statusLabel(caption){
 const tag=$('identity'),text=tag.querySelector('span')
 if(text.textContent===caption)return
 const from=tag.getBoundingClientRect().width
 for(const a of tag.getAnimations())if(a.id==='tagWidth')a.cancel()
 for(const a of text.getAnimations())a.cancel()
 text.textContent=caption
 const to=tag.offsetWidth
 if(!moving()||!to||!from)return
 if(from!==to)tag.animate([{width:from+'px'},{width:to+'px'}],{duration:180,easing,id:'tagWidth'})
 text.animate([{transform:'translateY(6px)'},{transform:'none'}],{duration:180,easing:'cubic-bezier(.4,0,.2,1)'})
 text.animate([{opacity:0},{opacity:1}],{duration:140,easing:'ease-out'})
}
