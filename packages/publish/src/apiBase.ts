/**
 * The base URL row above an API reference page's code samples. A reader who runs their own copy of the API types its
 * address once, and every sample on every page of the reference uses it; with several servers in the spec they pick
 * one. The address is kept in this browser's local storage for the site. It changes the samples' text, and when the
 * reference's Try it calls the reader's own server (tryAnyServer) it is where Try it sends, which its Send button names
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The row, or '' when the samples name no http(s) server to swap */
export function baseHtml(servers: string[], key: string, any = false): string {
  const list = [...new Set(servers.filter((s) => typeof s === 'string' && /^https?:\/\/[^\s"'<>`\\]+$/i.test(s)).map((s) => s.replace(/\/+$/, '')))].slice(0, 10)
  // A Try it that calls the reader's own server needs the field even when the spec names none
  if (!list.length && !any) return ''
  const chips =
    list.length > 1
      ? `<div class="api-base-servers" role="group" aria-label="Servers">${list.map((s, i) => `<button type="button" data-server="${esc(s)}" aria-pressed="${i === 0}">${esc(s.replace(/^https?:\/\//, ''))}</button>`).join('')}</div>`
      : ''
  return `<div class="api-base site-form" data-api-base="${esc(JSON.stringify({ servers: list, key }))}"><label class="api-base-label"><span>Base URL</span><input type="url" inputmode="url" spellcheck="false" autocomplete="off" value="${esc(list[0] ?? '')}" placeholder="https://your-server.example"></label>${chips}</div>`
}

/** Swaps the base URL in the page's samples as the reader types or picks a server, and remembers it for the site */
export const BASE_JS = `(()=>{
var row=document.querySelector('[data-api-base]');if(!row)return;
var d;try{d=JSON.parse(row.getAttribute('data-api-base'))}catch(e){return}
var input=row.querySelector('input'),chips=row.querySelectorAll('[data-server]'),now=d.servers[0]||'',store='hatch-api-base:'+d.key;
var ok=function(v){try{var u=new URL(v);return /^https?:$/.test(u.protocol)&&!/[\\s"'<>\`\\\\]/.test(v)}catch(e){return false}};
var first=d.servers[0]||'',orig=[];
// Each sample's text as built, so every swap starts from it and typing never rewrites other addresses
if(first){var codes=document.querySelectorAll('.api-side pre code, .api-side .hb-endpoint code');for(var i=0;i<codes.length;i++){var w=document.createTreeWalker(codes[i],NodeFilter.SHOW_TEXT),n;while((n=w.nextNode()))if(n.nodeValue.indexOf(first)>=0)orig.push([n,n.nodeValue])}}
function swap(next){
  next=next.replace(/\\/+$/,'');if(!ok(next)||next===now)return;
  for(var i=0;i<orig.length;i++)orig[i][0].nodeValue=orig[i][1].split(first).join(next);
  now=next;for(var j=0;j<chips.length;j++)chips[j].setAttribute('aria-pressed',String(chips[j].getAttribute('data-server')===next));
  row.dispatchEvent(new CustomEvent('api-base',{detail:next}));
}
function save(v){try{v===d.servers[0]?localStorage.removeItem(store):localStorage.setItem(store,v)}catch(e){}}
var kept=null;try{kept=localStorage.getItem(store)}catch(e){}
if(kept&&ok(kept)){input.value=kept;swap(kept)}
input.addEventListener('input',function(){var v=input.value.trim();if(ok(v)){swap(v);save(v.replace(/\\/+$/,''))}});
input.addEventListener('change',function(){if(!ok(input.value.trim()))input.value=now});
for(var k=0;k<chips.length;k++)chips[k].addEventListener('click',function(e){var v=e.currentTarget.getAttribute('data-server');input.value=v;swap(v);save(v)});
})();`
