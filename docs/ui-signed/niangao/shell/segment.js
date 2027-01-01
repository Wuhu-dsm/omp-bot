// Segmented controls measure the label actually on screen. Keep the indicator
// between the track and its text even when a label or window changes width.
function buildSegment(group){
 const highlight=document.createElement('i')
 highlight.className='slider'
 highlight.setAttribute('aria-hidden','true')
 group.prepend(highlight)
 function align(){
  const button=group.querySelector('button[aria-pressed=true]')
  if(!button||!button.offsetWidth){group.classList.remove('ready');return}
  highlight.style.width=button.offsetWidth+'px'
  highlight.style.transform='translateX('+button.offsetLeft+'px)'
  if(!group.classList.contains('ready')){
   highlight.getBoundingClientRect()
   group.classList.add('ready')
  }
 }
 new MutationObserver(align).observe(group,{subtree:true,attributes:true,attributeFilter:['aria-pressed']})
 new ResizeObserver(align).observe(group)
}
