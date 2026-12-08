/*
 * Light and dark. A site follows the reader's system setting until they pick
 * one with the switch in the header. The pick is remembered on their device and
 * set before the page draws, so it never flashes the other look first.
 */

/**
 * Dark-mode rules: under the system's dark setting unless the reader picked
 * light, and whenever they picked dark. Each entry is `[selector, declarations]`.
 * `:root` names the page itself
 */
export function darkCss(rules: [string, string][]): string {
  const scoped = (root: string) =>
    rules
      .map(
        ([sel, body]) =>
          `${sel
            .split(',')
            .map((s) => (s.trim() === ':root' ? root : `${root} ${s.trim()}`))
            .join(',')}{${body}}`,
      )
      .join('')
  return `@media (prefers-color-scheme:dark){${scoped(':root:not([data-theme=light])')}}\n${scoped(':root[data-theme=dark]')}\n`
}

/**
 * Loaded in the head, before the page draws: the reader's pick, and the switch. Demo frames get ?theme=dark to match.
 * `extra` runs first too (closed announcements, on sites that have them)
 */
export const modeJs = (
  extra = '',
) => `(function(){var k='hatch-theme',r=document.documentElement;try{var t=localStorage.getItem(k);if(t==='light'||t==='dark')r.setAttribute('data-theme',t)}catch(e){}${extra}
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-theme-toggle]');if(!b)return;var c=r.getAttribute('data-theme');var dark=c?c==='dark':matchMedia('(prefers-color-scheme: dark)').matches;var n=dark?'light':'dark';r.setAttribute('data-theme',n);try{localStorage.setItem(k,n)}catch(e){}demos()});
function demos(){var c=r.getAttribute('data-theme');var dark=c?c==='dark':matchMedia('(prefers-color-scheme: dark)').matches;[].forEach.call(document.querySelectorAll('iframe[data-hb-demo]'),function(f){var u=new URL(f.getAttribute('src'),location.href);if((u.searchParams.get('theme')==='dark')===dark)return;if(dark)u.searchParams.set('theme','dark');else u.searchParams.delete('theme');f.setAttribute('src',u.href)})}
document.addEventListener('DOMContentLoaded',demos);
document.addEventListener('load',function(e){var f=e.target;if(!f||f.tagName!=='IFRAME'||!f.hasAttribute('data-hb-demo')||!f.contentWindow)return;var c=r.getAttribute('data-theme');f.contentWindow.postMessage({hbTheme:(c?c==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light',hbFit:f.hasAttribute('data-fit')},'*')},true);
addEventListener('message',function(e){var h=e.data&&e.data.hbDemoFit;if(typeof h==='number'&&h>0){[].forEach.call(document.querySelectorAll('iframe[data-hb-demo][data-fit]'),function(f){if(f.contentWindow===e.source)f.style.height=Math.min(8000,Math.max(80,Math.ceil(h)+1))+'px'});return}var w=e.data&&e.data.hbDemoWheel;if(Array.isArray(w)&&[].some.call(document.querySelectorAll('iframe[data-hb-demo]'),function(f){return f.contentWindow===e.source})){scrollBy(Number(w[0])||0,Number(w[1])||0);return}var g=e.data&&e.data.hbDemoGrow;if(typeof g!=='number'||!(g>=0))return;[].forEach.call(document.querySelectorAll('iframe[data-hb-demo]'),function(f){if(f.contentWindow!==e.source)return;var base=Number(f.getAttribute('data-base'))||parseInt(f.style.height,10)||280;f.setAttribute('data-base',base);f.style.height=(g?Math.min(1200,f.offsetHeight+Math.min(g,1200)):base)+'px'})})})();`
export const MODE_JS = modeJs()

/** Docs: the sidebar the reader hid stays hidden, set before the page draws so nothing moves */
export const SIDE_HIDDEN_JS = `try{if(localStorage.getItem('hb-side-hidden')==='1')r.setAttribute('data-side','hidden')}catch(e){}`

/** Docs: the search key reads Ctrl K off a Mac, picked before the page draws so the label never swaps */
export const KEYS_JS = `if(!/Mac|iPhone|iPad|iPod/.test(navigator.platform||navigator.userAgent))r.setAttribute('data-keys','ctrl')`

/**
 * Put into each demo frame's pages: the page's light or dark mode, sent again once the frame loads
 * in case it read ?theme too early. A menu or popover that opens past the frame's bottom grows
 * the frame to show it, and the frame goes back to its height when it closes. The wheel scrolls
 * the page, unless something inside the demo can scroll that way. A frame with data-fit takes its
 * body's height instead, so nothing inside needs to scroll
 */
export const FRAME_JS = `(function(){var n0=-1,q=0,fit=0;function send(x){parent.postMessage({hbDemoGrow:x},'*')}
function fitNow(){var b=document.body;if(!b)return;var cs=getComputedStyle(b);parent.postMessage({hbDemoFit:b.getBoundingClientRect().height+parseFloat(cs.marginTop)+parseFloat(cs.marginBottom)},'*')}
function check(){q=0;var b=document.body;if(!b||n0<0||fit)return;if(b.children.length<=n0)return send(0);var over=0;for(var i=0;i<b.children.length;i++)over=Math.max(over,b.children[i].getBoundingClientRect().bottom-innerHeight);if(over>1)send(Math.ceil(over)+8)}
function soon(){if(!q){q=1;requestAnimationFrame(check)}}
function room(el,dx,dy){for(;el&&el.nodeType===1&&el!==document.body&&el!==document.documentElement;el=el.parentNode){var cs=getComputedStyle(el);if(dy&&/auto|scroll/.test(cs.overflowY)&&(dy<0?el.scrollTop>0:el.scrollTop+el.clientHeight<el.scrollHeight-1))return true;if(dx&&/auto|scroll/.test(cs.overflowX)&&(dx<0?el.scrollLeft>0:el.scrollLeft+el.clientWidth<el.scrollWidth-1))return true}return false}
addEventListener('wheel',function(e){if(e.ctrlKey||room(e.target,e.deltaX,e.deltaY))return;var k=e.deltaMode===1?16:e.deltaMode===2?innerHeight:1;e.preventDefault();parent.postMessage({hbDemoWheel:[e.deltaX*k,e.deltaY*k]},'*')},{passive:false});
addEventListener('message',function(e){if(e.source===parent&&e.data&&e.data.hbFit===true&&!fit&&document.body){fit=1;new ResizeObserver(fitNow).observe(document.body);fitNow()}var t=e.source===parent&&e.data&&e.data.hbTheme;if(t!=='dark'&&t!=='light')return;var r=document.documentElement;r.classList.toggle('dark',t==='dark');r.setAttribute('data-theme',t);r.style.colorScheme=t});
addEventListener('load',function(){n0=document.body.children.length;new MutationObserver(soon).observe(document.body,{subtree:true,childList:true,attributes:true})})})();`

/** The switch, for the header */
export const MODE_BUTTON = `<button type="button" class="mode-toggle" data-theme-toggle aria-label="Switch between light and dark"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" stroke="none"/></svg></button>`

export const MODE_CSS = `.top>.mode-toggle:last-child{margin-right:calc((14px - var(--h-control)) / 2)}.mode-toggle{display:inline-grid;place-items:center;flex:none;width:var(--h-control);height:var(--h-control);padding:0;border:0;border-radius:var(--h-radius-sm);background:none;color:var(--h-text-muted);cursor:pointer}
.mode-toggle .i{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5}
@media (hover:hover) and (pointer:fine){.mode-toggle:hover{background:color-mix(in srgb,var(--h-text) 6%,transparent);color:var(--h-text)}}
`
