/*
 * The picture viewer on published sites: blogs, portfolios, pages and docs.
 *
 * Every picture in a post or doc opens full screen (all but icon-sized ones). It grows out of
 * the picture you clicked and shrinks back into the one you end on (View Transitions; a plain swap when the browser has none or the
 * reader asked for less motion). With more than one picture on the page, arrows,
 * the arrow keys or a swipe step through them, and a counter says where you are.
 * Escape, a click outside the arrows or the close button puts it back. No dependencies.
 */

const ICON = (d: string) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`
const ICON_X = ICON('M4 4l8 8M12 4l-8 8')
const ICON_PREV = ICON('M10 3.5 5.5 8l4.5 4.5')
const ICON_NEXT = ICON('M6 3.5 10.5 8 6 12.5')

/** Pictures that can open: in a post's text, a doc page or a docs home page written in HTML, not inside a link, button, cards or a demo */
const PICTURE_SELECTOR = 'article.doc img, article.note .prose img, .docs-home.is-html img'

export const PICTURES_JS = `(function(){
var all=[],list=[],dlg,big,count,prevB,nextB,cur=-1,back=null;
var motion=function(){return !!document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches};
/* Only pictures on screen count: a light or dark only copy that the theme hides isn't one more picture */
var shown=function(){return all.filter(function(im){return im.isConnected&&im.getClientRects().length&&worth(im)}).sort(function(a,b){return a.compareDocumentPosition(b)&4?-1:1})};
/* The biggest file the page offers for a picture (its srcset), and its width in pixels: the page may show a smaller one */
var best=function(im){var top=null;(im.getAttribute('srcset')||'').split(',').forEach(function(c){var m=c.trim().match(/^(\\S+)\\s+(\\d+)w$/);if(m&&(!top||+m[2]>top.w))top={src:new URL(m[1],document.baseURI).href,w:+m[2]}});
var nw=im.naturalWidth,nh=im.naturalHeight;if(top&&nw&&top.w>nw)return {src:top.src,w:top.w,h:top.w*nh/nw};return {src:im.currentSrc||im.src,w:nw,h:nh}};
var src=function(im){return best(im).src};
[].forEach.call(document.querySelectorAll(${JSON.stringify(PICTURE_SELECTOR)}),function(im){
if(im.closest('a,button,.hb-cards,.hb-demo'))return;
var set=function(){if(all.indexOf(im)<0)add(im)};
if(im.complete)set();else im.addEventListener('load',set,{once:true})});
/*
 * Every picture in the text opens, so readers never have to guess which ones do. Small ones
 * (an icon or a badge, under 64px both ways on the page) stay plain. Checked again when the window changes size or turns, or the theme changes
 */
function worth(im){var r=im.getBoundingClientRect();if(!im.naturalWidth||!r.width||!r.height)return false;return r.width>=64||r.height>=64}
function mark(im){var on=worth(im);im.classList.toggle('zoomable',on);
if(on){im.tabIndex=0;im.setAttribute('role','button');im.setAttribute('aria-label',(im.alt||'Picture')+', open full screen')}
else if(im.getAttribute('role')==='button'){im.removeAttribute('tabindex');im.removeAttribute('role');im.removeAttribute('aria-label')}}
var later=0,remark=function(){if(!later)later=requestAnimationFrame(function(){later=0;if(!dlg||!dlg.open)all.forEach(mark)})};addEventListener('resize',remark);
/* A theme switch shows the other copy of a light or dark only picture, hidden (so not marked) until now */
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',remark);new MutationObserver(remark).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','class']});
function add(im){all.push(im);mark(im);
im.addEventListener('click',function(){if(im.classList.contains('zoomable'))open(im)});
im.addEventListener('keydown',function(e){if((e.key==='Enter'||e.key===' ')&&im.classList.contains('zoomable')){e.preventDefault();open(im)}})}
function build(){
dlg=document.createElement('dialog');dlg.className='img-zoom';dlg.setAttribute('aria-label','Picture');
dlg.innerHTML='<button type="button" class="img-zoom-close" aria-label="Close">'+${JSON.stringify(ICON_X)}+'</button><img alt=""><button type="button" class="img-zoom-step img-zoom-prev" aria-label="Previous picture">'+${JSON.stringify(ICON_PREV)}+'</button><button type="button" class="img-zoom-step img-zoom-next" aria-label="Next picture">'+${JSON.stringify(ICON_NEXT)}+'</button><p class="img-zoom-count" aria-live="polite"></p>';
big=dlg.querySelector('img');count=dlg.querySelector('.img-zoom-count');prevB=dlg.querySelector('.img-zoom-prev');nextB=dlg.querySelector('.img-zoom-next');
var swiped=false,sx=0,sy=0,touch=false;
dlg.addEventListener('click',function(e){if(swiped){swiped=false;return}var b=e.target.closest&&e.target.closest('.img-zoom-step');if(b)step(b===prevB?-1:1);else shut()});
dlg.addEventListener('cancel',function(e){e.preventDefault();shut()});
dlg.addEventListener('keydown',function(e){if(e.altKey||e.ctrlKey||e.metaKey)return;var d=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:e.key==='Home'?-cur:e.key==='End'?list.length-1-cur:0;if(!d||list.length<2)return;e.preventDefault();if(document.documentElement.dir==='rtl'&&(e.key==='ArrowRight'||e.key==='ArrowLeft'))d=-d;step(d)});
dlg.addEventListener('pointerdown',function(e){touch=e.pointerType!=='mouse';sx=e.clientX;sy=e.clientY});
dlg.addEventListener('pointerup',function(e){if(!touch||list.length<2)return;var dx=e.clientX-sx,dy=e.clientY-sy;if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.5){swiped=true;step(dx<0?1:-1);setTimeout(function(){swiped=false},400)}});
document.body.appendChild(dlg)}
function show(i){cur=i;var im=list[i];big.src=src(im);big.alt=im.alt;dlg.setAttribute('aria-label',im.alt||'Picture');
var many=list.length>1;prevB.hidden=nextB.hidden=count.hidden=!many;prevB.disabled=i===0;nextB.disabled=i===list.length-1;count.textContent=many?(i+1)+' of '+list.length:'';
[i-1,i+1].forEach(function(j){if(list[j])(new Image()).src=src(list[j])})}
/* One picture carries the shared name at a time, so the browser morphs it into the other */
function morph(from,update,to){if(!motion()||!from||!from.isConnected||!from.getClientRects().length){update();return}
from.style.viewTransitionName='hb-picture';
var t=document.startViewTransition(function(){from.style.viewTransitionName='';update();var el=to();if(el)el.style.viewTransitionName='hb-picture'});
t.finished.finally(function(){var el=to();if(el)el.style.viewTransitionName=''})}
/* The bigger file gets a moment (a fifth of a second at most) to arrive, so the picture doesn't open empty */
var opening=false;
function open(im){if(!dlg)build();if(dlg.open||opening)return;list=shown();back=im;var i=list.indexOf(im);if(i<0)return;opening=true;
var pre=new Image();pre.src=src(im);var go=function(){if(!opening)return;opening=false;morph(im,function(){show(i);dlg.showModal();dlg.querySelector('.img-zoom-close').focus()},function(){return big})};
if(pre.decode)pre.decode().then(go,go);setTimeout(go,200)}
function step(d){var i=Math.max(0,Math.min(list.length-1,cur+d));if(i===cur)return;
var next=new Image();next.src=src(list[i]);var go=function(){show(i);var b=d<0?prevB:nextB;if(b.disabled)(d<0?nextB:prevB).focus()};
if(next.decode)next.decode().then(go,go);else go()}
function shut(){if(!dlg.open)return;var im=list[cur];
/* Land on the picture you ended on, scrolled into view the way a photos app does */
if(im&&im!==back)im.scrollIntoView({block:'nearest'});
/* Focus after close, or the dialog hands it back to the picture it opened from */
morph(big,function(){dlg.close();var f=im&&im.isConnected?im:back;if(f)f.focus({preventScroll:true})},function(){return im})}
})();
`

export const PICTURES_CSS = `
img.zoomable{cursor:zoom-in}
/* Pinch zoom still works, but a drag never scrolls the page behind, and a sideways swipe reaches the script */
dialog.img-zoom{touch-action:pinch-zoom;box-sizing:border-box;width:100vw;max-width:none;height:100dvh;max-height:none;margin:0;padding:56px 24px 48px;border:0;background:transparent;overflow:hidden;overscroll-behavior:contain;cursor:zoom-out}
/* The picture always fits the screen inside the padding: the grid track can't grow past the dialog, and the picture can't grow past the track */
dialog.img-zoom[open]{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center}
html:has(dialog.img-zoom[open]){overflow:hidden}
dialog.img-zoom::backdrop{background:color-mix(in srgb,var(--h-bg) 94%,transparent)}
dialog.img-zoom img{display:block;width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain;border-radius:var(--h-radius-lg);box-shadow:var(--h-shadow-md),0 0 0 1px var(--h-border)}
.img-zoom-close,.img-zoom-step{position:fixed;display:grid;place-items:center;width:var(--h-control);height:var(--h-control);padding:0;border:0;border-radius:var(--h-radius-sm);background:none;color:var(--h-text-muted);cursor:pointer;-webkit-tap-highlight-color:transparent}
.img-zoom .i{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.img-zoom-close{top:12px;right:12px}
.img-zoom-step{top:50%;translate:0 -50%}
.img-zoom-prev{left:8px}
.img-zoom-next{right:8px}
.img-zoom-step[hidden]{display:none}
.img-zoom-step:disabled{opacity:.35;cursor:default}
.img-zoom-count{position:fixed;left:0;right:0;bottom:14px;margin:0;text-align:center;font-size:var(--h-text-sm,13px);color:var(--h-text-muted);font-variant-numeric:tabular-nums;pointer-events:none}
.img-zoom-count[hidden]{display:none}
@media (hover:hover) and (pointer:fine){.img-zoom-close:hover,.img-zoom-step:not(:disabled):hover{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text)}}
@media (pointer:coarse){.img-zoom-close,.img-zoom-step{width:44px;height:44px}.img-zoom-step{top:auto;bottom:4px;translate:none}.img-zoom-count{bottom:18px}}
/* Browsers without View Transitions fade it in instead */
@supports not (view-transition-name:none){@media (prefers-reduced-motion:no-preference){dialog.img-zoom[open],dialog.img-zoom[open]::backdrop{animation:img-zoom-in var(--h-dur-2) var(--h-ease)}}}
@keyframes img-zoom-in{from{opacity:0}}
::view-transition-group(hb-picture){animation-duration:var(--h-dur-3,.24s);animation-timing-function:var(--h-ease,ease)}
::view-transition-old(hb-picture),::view-transition-new(hb-picture){height:100%;object-fit:contain}
@media (prefers-reduced-motion:reduce){::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation:none!important}}
`
