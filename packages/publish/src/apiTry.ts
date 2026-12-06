import { authWays, deref, exampleOf, mediaOf, paramsOf, sample, serverUrl, type Spec } from '@hatch/openapi'

/**
 * The try-it panel on an API reference page: the reader fills in the parameters and their own key, and the request
 * goes from their browser straight to the API.
 *
 * - Nothing is stored: the key lives in the page's memory and is gone when the page closes. It never goes in an
 *   address, local storage or a cookie, and the field asks password managers to leave it alone.
 * - No proxy: Hatch never sends the request for the reader, so there is no server of ours that a page could point
 *   at someone's internal network. Whether a browser may call the API is the API's own CORS answer.
 * - The page may call only the servers the spec or the site's settings list: the panel offers no other, and the
 *   site's policy (connect-src) lets the browser reach only their origins.
 * - The request carries no cookies (credentials: omit) and no referrer. Path values are escaped, `.` and `..` too,
 *   so a value can't step to another endpoint. The answer is shown as text, never as HTML.
 *
 * The panel's frame (a closed "Try it" row) is drawn with the page, so opening it moves nothing else. Its fields are
 * made by TRY_JS the first time it opens.
 */

export interface TryData {
  method: string
  path: string
  servers: string[]
  /** Sends to the page's Base URL field, the reader's own server (tryAnyServer) */
  any?: boolean
  /** `help`: how a reader gets one, from the scheme's description */
  auth: { name: string; kind: 'bearer' | 'basic' | 'apiKey'; param?: string; in?: 'header' | 'query' | 'cookie'; help?: string }[]
  params: { name: string; in: 'path' | 'query' | 'header'; required: boolean; value: string; hint: string }[]
  body?: { type: string; text: string }
}

/** Only http(s) addresses, as written: the panel and the site's policy both use these */
const callable = (servers: string[]) =>
  [
    ...new Set(
      servers
        .filter((s) => typeof s === 'string')
        .map((s) => s.replace(/\/+$/, ''))
        .filter((s) => {
          // Only addresses whose origin a site policy can name: a server with a {variable} left in its host can't be called
          try {
            return /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(new URL(s).origin) && /^https?:\/\//i.test(s)
          } catch {
            return false
          }
        }),
    ),
  ].slice(0, 10)

/** The origins a site's pages may call for their try-it panels */
export const originsOf = (servers: string[]) => [...new Set(callable(servers).map((s) => new URL(s).origin))]

/** What the panel needs for one operation, or null when there's nothing it can call */
export function tryData(spec: Spec, method: string, path: string, servers?: string[], any = false): TryData | null {
  const op = spec.paths?.[path]?.[method.toLowerCase() as 'get']
  // A path that doesn't start at the server's root could name another host ("@evil.example/x")
  if (!op || !path.startsWith('/')) return null
  const list = callable(servers?.length ? servers : (Array.isArray(spec.servers) ? spec.servers : []).map(serverUrl))
  if (!list.length && !any) return null
  const ways = authWays(spec, op).filter((w) => w.in !== 'cookie')
  const params = paramsOf(spec, path, op)
    .filter((p): p is typeof p & { in: 'path' | 'query' | 'header' } => p.in === 'path' || p.in === 'query' || p.in === 'header')
    .map((p) => {
      const v = p.example ?? (p.required && p.schema ? sample(spec, p.schema) : undefined)
      return {
        name: p.name!,
        in: p.in,
        required: !!p.required || p.in === 'path',
        value: v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v),
        hint: (p.description ?? '').split('\n')[0]!.slice(0, 160),
      }
    })
  const body = op.requestBody ? mediaOf(deref(spec, op.requestBody).content) : undefined
  const example = body ? exampleOf(spec, body.media, 'readOnly') : undefined
  return {
    method: method.toUpperCase(),
    path,
    servers: list,
    ...(any ? { any: true } : {}),
    auth: ways.map((w) => {
      const help = (typeof w.description === 'string' ? w.description : '').replace(/\s+/g, ' ').replace(/`/g, '').trim().slice(0, 320)
      return { name: w.name, kind: w.kind, ...(w.param ? { param: w.param, in: w.in } : {}), ...(help ? { help: help.replace(/\.?$/, '.') } : {}) }
    }),
    params,
    ...(body && /json|text|xml|form-urlencoded/i.test(body.type)
      ? { body: { type: body.type, text: example === undefined ? '' : typeof example === 'string' ? example : JSON.stringify(example, null, 2) } }
      : {}),
  }
}

/** The panel's frame and its data. JSON in a script tag runs nothing, and `<` is escaped so it can't close the tag */
export const tryHtml = (d: TryData) =>
  `<details class="api-try" data-api-try><summary>Try it</summary><div class="api-try-body"></div><script type="application/json" class="api-try-data">${JSON.stringify(d)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')}</script></details>`

export const TRY_JS = `(()=>{
var h=function(t,a,k){var e=document.createElement(t);if(a)for(var n in a)e.setAttribute(n,a[n]);if(k!=null)e.textContent=k;return e};
var seg=function(v){return v==='.'||v==='..'?v.replace(/\\./g,'%2E'):encodeURIComponent(v)};
var uid=0;
function build(box){
  var d=JSON.parse(box.querySelector('.api-try-data').textContent),body=box.querySelector('.api-try-body'),f=h('form',{novalidate:'','class':'site-form'}),fields=[],id=function(){return 'api-try-'+(++uid)};
  var row=function(label,input,hint){var w=h('div',{'class':'api-try-row'}),i=id();input.id=i;var l=h('label',{'for':i},label);w.appendChild(l);w.appendChild(input);if(hint)w.appendChild(h('span',{'class':'api-try-hint'},hint));f.appendChild(w);return input};
  var server,base=d.any&&document.querySelector('[data-api-base] input');
  if(base){server={get value(){return base.value.trim().replace(/\\/+$/,'')}};f.appendChild(h('p',{'class':'api-try-hint'},'Sends to the Base URL above. Your server must allow this site to call it (CORS).'))}
  else if(d.servers.length>1){server=h('select');d.servers.forEach(function(s){server.appendChild(h('option',{value:s},s))});row('Server',server)}else{server={value:d.servers[0]};var p=h('p',{'class':'api-try-hint'},d.servers[0]);f.appendChild(p)}
  var auth=null;if(d.auth.length){var a=d.auth[0];auth={way:a,input:row(a.kind==='apiKey'?a.param:a.kind==='basic'?'Username:password':'Token',h('input',{type:'password',autocomplete:'off','data-1p-ignore':'','data-lpignore':'true',spellcheck:'false',placeholder:a.kind==='apiKey'?'Your API key':'Your token'}),(a.help?a.help+' ':'')+'Kept on this page only, never saved.')}}
  d.params.forEach(function(p){fields.push({p:p,input:row(p.name+(p.required?'':' (optional)'),h('input',{value:p.value,spellcheck:'false'}),p.hint)})});
  var ta=null;if(d.body){ta=row('Body',h('textarea',{rows:String(Math.min(14,Math.max(4,d.body.text.split('\\n').length))),spellcheck:'false'}));ta.value=d.body.text}
  var send=h('button',{type:'submit','class':'btn primary'},'Send '+d.method);
  // Sent to the reader's own server, the button names where the key goes
  // A placeholder address (your-server, *.example) can't answer, so Send waits for the reader's own
  var wait=h('p',{'class':'api-try-hint'},'Put your server\u2019s address in Base URL to send.');
  if(base){var name=function(){var t='Send '+d.method,ph=true;try{var u=new URL(server.value);if(/^https?:$/.test(u.protocol)){t+=' to '+u.host;ph=/^your-|(^|\\.)example(\\.(com|net|org))?$/i.test(u.hostname)}}catch(e){}send.textContent=t;send.disabled=ph;wait.hidden=!ph};name();base.addEventListener('input',name);base.closest('[data-api-base]').addEventListener('api-base',name)}
  var out=h('div',{'class':'api-try-out',role:'status','aria-live':'polite'});
  f.appendChild(send);if(base)f.appendChild(wait);body.appendChild(f);body.appendChild(out);
  f.addEventListener('submit',function(e){e.preventDefault();
    var path=d.path,q=new URLSearchParams(),hd=new Headers(),miss=[];
    fields.forEach(function(x){var v=x.input.value;if(!v){if(x.p.required)miss.push(x.p.name);return}if(x.p.in==='path')path=path.split('{'+x.p.name+'}').join(seg(v));else if(x.p.in==='query')q.append(x.p.name,v);else try{hd.set(x.p.name,v)}catch(err){miss.push(x.p.name)}});
    if(miss.length){out.textContent='Fill in '+miss.join(', ')+'.';return}
    if(auth&&auth.input.value){var k=auth.input.value,w=auth.way;try{if(w.kind==='bearer')hd.set('Authorization','Bearer '+k);else if(w.kind==='basic')hd.set('Authorization','Basic '+btoa(k));else if(w.in==='query')q.set(w.param,k);else hd.set(w.param,k)}catch(err){out.textContent='That key has characters a header can\\'t carry.';return}}
    var init={method:d.method,headers:hd,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',mode:'cors',redirect:'error'};
    if(ta&&ta.value&&d.method!=='GET'&&d.method!=='HEAD'){hd.set('Content-Type',d.body.type);init.body=ta.value}
    var qs=q.toString(),url=server.value+path+(qs?'?'+qs:''),t0=performance.now();try{var o=new URL(server.value);if(!/^https?:$/.test(o.protocol)||new URL(url).origin!==o.origin)throw 0}catch(err){out.textContent=base?'Put your server\\u2019s address in Base URL, like https://notes.example.com.':'That address leaves the API\\u2019s server.';return}
    send.disabled=true;out.textContent='Sending\\u2026';
    fetch(url,init).then(function(r){return r.text().then(function(t){
      var ms=Math.round(performance.now()-t0),txt=t;try{txt=JSON.stringify(JSON.parse(t),null,2)}catch(err){}if(txt.length>200000)txt=txt.slice(0,200000)+'\\n\\u2026';
      out.textContent='';var head=h('p',{'class':'api-try-status'+(r.ok?' ok':' bad')},r.status+' '+(r.statusText||'')+' \\u00b7 '+ms+' ms');var pre=h('pre',{tabindex:'0'});pre.appendChild(h('code',null,txt||'(empty)'));out.appendChild(head);out.appendChild(pre)})}).catch(function(){
      out.textContent='The request didn\\u2019t get an answer. The server may be down, or it doesn\\u2019t let this site call it (CORS).'}).then(function(){send.disabled=false})
  })
}
document.querySelectorAll('[data-api-try]').forEach(function(box){box.addEventListener('toggle',function(){if(box.open&&!box.dataset.ready){box.dataset.ready='1';build(box)}})})
})();`
