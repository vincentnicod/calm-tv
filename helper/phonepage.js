// The page a paired phone opens (phone.js). It is served whole over HTTPS and loads nothing else.
// The invitation never goes in a request URL. The session cookie cannot be read by the page.
const editor = require('./editorpage');
const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark"><title>Calm remote</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;color:#fbf7f2;background:linear-gradient(155deg,#24364c,#101825) fixed;
font:17px/1.4 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}main{max-width:420px;margin:auto;
padding:24px 20px 38px;padding-bottom:calc(28px + env(safe-area-inset-bottom,0px))}
h1{font-weight:600;letter-spacing:-1px;font-size:32px;margin:0}h2{font-size:15px;font-weight:600;color:#cbd6df;margin:22px 0 8px}
p{color:#cbd6df;margin:7px 0 18px}#status{font-size:16px;min-height:24px}
input,button{color:inherit;border:none;font:inherit;border-radius:20px;background:#ffffff16;width:100%;min-height:54px}
button{font-weight:600;padding:8px;touch-action:manipulation;-webkit-user-select:none;user-select:none}button:active{background:#ffffff3d}
button:focus-visible,input:focus-visible{outline:3px solid #f2be94;outline-offset:2px}
button:disabled{opacity:.5}input{padding:14px 18px;font-size:19px;margin:0 0 10px}input::placeholder{color:#c2cedc}
.pad{width:min(72vw,30vh,278px);height:min(72vw,30vh,278px);min-width:190px;min-height:190px;margin:0 auto 20px;position:relative;
background:#ffffff13;border-radius:50%}
.pad button{font-size:28px;position:absolute;left:33.33%;top:33.33%;width:33.33%;height:33.33%;min-height:0;
background:transparent;border-radius:100%}.pad button:active{background:#ffffff29}
#ok,#pair{font-size:19px;background:#f8f6f1;color:#142234}#ok:active,#pair:active{background:#f2be94}
#up{top:0}#left{left:0}#right{left:66.66%}#down{top:66.66%}
.row{display:flex}.row button{flex:1;min-width:0}.row button+button{margin-left:10px}.row svg{width:26px;height:26px;display:block;margin:auto}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-gap:10px}
.grid button{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#shot{width:100%;display:block;border-radius:14px;background:#000;aspect-ratio:16/9;margin-bottom:10px}
.tabs{margin-bottom:18px}.tabs .on{background:#f8f6f1;color:#142234}
summary{padding:14px 4px;color:#cbd6df}.keys{display:grid;grid-template-columns:repeat(4,1fr);grid-gap:8px}
#poweroff.sure{background:#c4453a}
small{display:block;color:#bbc9d8;margin:22px 0 14px;font-size:14px}
@media(min-width:820px){main{max-width:920px;padding-top:44px}#remote{display:grid;grid-template-columns:320px 1fr;grid-gap:0 56px;align-items:start}
.pad{width:278px;height:278px}.grid{grid-template-columns:repeat(3,minmax(0,1fr))}#join{max-width:420px}}
@media(max-height:480px) and (orientation:landscape){main{max-width:820px;padding-top:12px}#remote{display:grid;grid-template-columns:230px 1fr;grid-gap:0 28px;align-items:start}
.pad{width:200px;height:200px}}${editor.CSS}</style></head><body><main><h1>Calm remote</h1>
<p role="status" id="status" aria-live="polite">Checking connection…</p>
<section id="join" hidden><p>Use only on your private network. Check the certificate against the TV before pairing. Anyone with this code can pair once.</p>
<button id="pair">Pair this device</button></section>
<section id="remote" hidden><div>
<div data-may="navigate control"><div class="row tabs" id="modes" data-may="control"><button id="mcalm">Calm</button><button id="mtv">Whole TV</button></div>
<div class="pad"><button id="up" aria-label="Up">↑</button><button id="left" aria-label="Left">←</button>
<button id="ok">OK</button><button id="right" aria-label="Right">→</button><button id="down" aria-label="Down">↓</button></div>
<div class="row"><button id="back">Back</button><button id="home">Home</button><button id="switch">Switch</button><button id="menu" hidden>Menu</button></div>
<details id="more" hidden><summary>Numbers and colours</summary><div class="keys" id="keys"></div></details></div>
<div data-may="volume"><h2>Volume</h2><div class="row"><button id="volumedown" aria-label="Quieter">−</button>
<button id="mute">Mute</button><button id="volumeup" aria-label="Louder">+</button></div></div>
<div data-may="media"><h2>Playback</h2><div class="row"><button id="rewind" aria-label="Rewind">
<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 5v14L2 12zM22 5v14l-9-7z"/></svg></button>
<button id="play" aria-label="Play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4v16l14-8z"/></svg></button>
<button id="pause" aria-label="Pause"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg></button>
<button id="forward" aria-label="Fast forward"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M2 5v14l9-7zM13 5v14l9-7z"/></svg></button></div></div>
</div><div>
<div data-may="preview"><h2>Screen</h2><img id="shot" alt="The TV screen" hidden><p id="shotmsg" hidden></p><button id="look">Show the screen</button></div>
<div data-may="type"><h2>Find on the TV</h2><input id="find" maxlength="64" type="search" aria-label="Find on TV" placeholder="Type in Find"
autocapitalize="off" autocomplete="off" spellcheck="false" enterkeyhint="search">
<button id="first" disabled>Open first result</button></div>
<div data-may="open"><h2>Dock</h2><div id="favs" class="grid"></div></div>
<div data-may="inputs"><h2>Inputs</h2><div id="ins" class="grid"></div></div>
<div data-may="settings"><h2>Home</h2><button id="open">Edit Home</button></div>
<div data-may="power"><h2>Power</h2><button id="poweroff">Turn the TV off</button></div>
<small id="hint"></small>
<button id="leave">Give up access</button></div>
</section>
${editor.HTML}</main>
<script>
(function(){
  function el(i){return document.getElementById(i)}
  var join=el('join'),remote=el('remote'),status=el('status'),q=el('find'),first=el('first'),off=el('poweroff'),
    typing,queue=[],sending=false,may=[],ready='',sure=0,rep=0,wide=false,looking=0,shotUrl='';
  var invitation=location.hash.slice(1);
  if(invitation)history.replaceState(null,'','/');
  function post(route,data,cb){
    var req=new XMLHttpRequest();
    req.open('POST',route);req.setRequestHeader('Content-Type','application/json');req.timeout=10000;
    req.onerror=req.ontimeout=function(){cb(0,{})};
    req.onload=function(){var d={};try{d=JSON.parse(req.responseText)}catch(e){}cb(req.status,d)};
    req.send(JSON.stringify(data))
  }
  function kind(){
    var u=navigator.userAgent;
    return /iPhone/.test(u)?'iPhone':/iPad/.test(u)||(/Macintosh/.test(u)&&navigator.maxTouchPoints>1)?'iPad':
      /Android/.test(u)?'Android':/Macintosh|Windows|Linux|CrOS/.test(u)?'Computer':'Phone'
  }
  function expired(){
    queue=[];may=[];look(false);clearTimeout(typing);q.value='';remote.hidden=true;join.hidden=true;el('edit').hidden=true;
    status.textContent='Access ended. Pair again in the TV manager under Phone remote.'
  }
  function list(box,items,act){
    box.textContent='';
    items.forEach(function(f){
      var button=document.createElement('button');button.textContent=f.label;
      button.onclick=function(){send(act(f))};box.appendChild(button)
    })
  }
  function connected(code,r){
    if(code===202&&r.confirmation){
      invitation='';join.hidden=true;remote.hidden=true;
      status.textContent='Match '+r.confirmation+' on the TV. Press OK there to approve, or Back to cancel.';
      setTimeout(function(){post('/state',{},connected)},1000);
      return
    }
    el('pair').disabled=false;
    if(code===401||code===403)return expired();
    if(code!==200||!r.ok){status.textContent='TV unavailable. Check Wi-Fi and try again.';return}
    invitation='';join.hidden=true;remote.hidden=false;ready=r.name+' · connected';status.textContent=ready;
    may=r.permissions||[];
    [].forEach.call(document.querySelectorAll('[data-may]'),function(e){
      e.hidden=!e.getAttribute('data-may').split(' ').some(function(p){return may.indexOf(p)>=0})
    });
    mode(may.indexOf('control')>=0&&(wide||may.indexOf('navigate')<0));el('mcalm').hidden=may.indexOf('navigate')<0;
    if(!(r.inputs||[]).length)el('ins').parentNode.hidden=true;
    list(el('favs'),r.favourites||[],function(f){return{action:'favourite',index:f.index,id:f.id}});
    list(el('ins'),r.inputs||[],function(f){return{action:'input',id:f.id}});
    var h=Math.max(1,Math.round((r.expires-Date.now())/36e5));
    el('hint').textContent='With Calm the arrows work in Calm Home, Find and Switch on an awake TV. '+
      (kind()==='Computer'&&may.some(function(p){return p==='navigate'||p==='control'})?'The arrow keys, Enter and Escape of this keyboard work too. ':'')+
      'The owner changes what this device may do in the TV manager. Access ends in '+(h<48?h+' h.':Math.round(h/24)+' days.')
  }
  // Calm: events for Home and Switch. Whole TV: the buttons of the remote, in every app
  function mode(on){
    wide=on;el('mtv').className=on?'on':'';el('mcalm').className=on?'':'on';
    el('switch').hidden=on;el('menu').hidden=el('more').hidden=!on
  }
  function key(id){send(wide?{action:'tv',key:id}:{action:id})}
  function look(on){
    clearTimeout(looking);looking=0;
    el('look').textContent=on?'Stop looking':'Show the screen';
    if(!on){if(shotUrl)URL.revokeObjectURL(shotUrl);shotUrl='';el('shot').hidden=true;el('shotmsg').hidden=true;return}
    var until=Date.now()+3e5,why={'private':'Hidden: a code or settings are on the TV. If not, open Home on it once.',unsupported:'This TV gives no picture.',off:'The screen is off.'};
    function say(t){el('shotmsg').hidden=!t;el('shotmsg').textContent=t}
    say('A moment…');
    (function next(){
      var req=new XMLHttpRequest();looking=-1;
      req.open('POST','/preview');req.setRequestHeader('Content-Type','application/json');req.timeout=15000;req.responseType='blob';
      function again(){if(looking)looking=Date.now()<until?setTimeout(next,2200):(look(false),0)}
      req.onerror=req.ontimeout=function(){if(looking){el('shot').hidden=true;say('TV unavailable. Check the connection.');again()}};
      req.onload=function(){
        if(!looking)return;
        if(req.status===401)return expired();
        if(req.status===403){look(false);return}
        if(/jpeg/.test(req.getResponseHeader('Content-Type')||'')){
          if(shotUrl)URL.revokeObjectURL(shotUrl);
          shotUrl=URL.createObjectURL(req.response);el('shot').src=shotUrl;el('shot').hidden=false;
          say(req.response.size<4000?'Black: a protected film, or a dark screen.':'');return again()
        }
        var f=new FileReader();
        f.onload=function(){
          var r={};try{r=JSON.parse(f.result)}catch(e){}
          if(!looking)return;
          if(r.reason!=='busy'){el('shot').hidden=true;say(why[r.reason]||'TV unavailable.')}
          again()
        };
        f.readAsText(req.response)
      };
      req.send('{}')
    })()
  }
  function drain(){
    if(sending||!queue.length)return;
    var next=queue.shift();sending=true;
    post('/event',next,function(code,r){
      sending=false;
      if(code===401||(code===403&&!r.denied))return expired();
      if(code!==200){
        queue=[];status.textContent=code===403?'Not allowed for this device. Change it in the TV manager.':
          r.owner?'Use the remote of the TV here. This app is for the owner only.':
          r.unsupported?'The TV did not take this button.':
          code===409?(next.action==='input'?'This input is no longer connected.':'Open Home or close the overlay and try again.'):
          code===429?'Slow down and try again.':'TV unavailable. Check the connection.';return
      }
      status.textContent=ready;drain()
    })
  }
  function send(data){
    clearTimeout(typing);
    if(remote.hidden)return;
    if(data.action==='find'&&queue.length&&queue[queue.length-1].action==='find')queue.pop();
    if(queue.length>=3)return;
    queue.push(data);drain()
  }
  if(/^[0-9a-f]{64}$/.test(invitation)){
    status.textContent='Ready to pair';join.hidden=false;
    el('pair').onclick=function(){this.disabled=true;post('/pair',{invite:invitation,kind:kind()},connected)}
  }else post('/state',{},connected);
  ['up','down','left','right','ok','back','home','menu'].forEach(function(id){el(id).onclick=function(){key(id)}});
  ['switch','mute','play','pause','rewind','forward'].forEach(function(id){el(id).onclick=function(){send({action:id})}});
  ['1','2','3','red','4','5','6','green','7','8','9','yellow','info','0','','blue'].forEach(function(id){
    var b=document.createElement(id?'button':'span');b.textContent=id.charAt(0).toUpperCase()+id.slice(1);
    if(id)b.onclick=function(){send({action:'tv',key:id})};
    el('keys').appendChild(b)
  });
  el('mcalm').onclick=function(){mode(false)};el('mtv').onclick=function(){mode(true)};
  el('look').onclick=function(){look(!looking)};
  // the volume goes on while the button is held
  ['volumeup','volumedown'].forEach(function(id){
    var b=el(id);
    function stop(){clearInterval(rep);rep=0}
    b.onpointerdown=function(){send({action:id});stop();rep=setInterval(function(){if(!queue.length)send({action:id})},220)};
    b.onpointerup=b.onpointerleave=b.onpointercancel=stop;
    b.onclick=function(e){if(e.detail===0)send({action:id})};
    b.oncontextmenu=function(){return false}
  });
  off.onclick=function(){
    if(!sure){
      off.textContent='Tap again to turn it off';off.className='sure';
      sure=setTimeout(function(){sure=0;off.textContent='Turn the TV off';off.className=''},4000);return
    }
    clearTimeout(sure);sure=0;off.textContent='Turn the TV off';off.className='';send({action:'poweroff',sure:true})
  };
  q.oninput=function(){
    first.disabled=!q.value.trim();clearTimeout(typing);
    typing=setTimeout(function(){send({action:'find',query:q.value,first:false})},220)
  };
  el('leave').onclick=function(){if(confirm('Give up access to this TV?'))post('/leave',{},expired)};
  first.onclick=function(){if(q.value.trim()){q.blur();send({action:'find',query:q.value,first:true})}};
  q.onkeydown=function(e){if(e.key==='Enter'){e.preventDefault();clearTimeout(typing);q.blur();send({action:'find',query:q.value,first:false})}};
  // a computer's keyboard: the arrows, Enter and Escape, unless a field or a button has the focus
  document.addEventListener('keydown',function(e){
    var k={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',Enter:'ok',Escape:'back'}[e.key],a=document.activeElement;
    if(!k||remote.hidden||(may.indexOf('navigate')<0&&!wide)||e.ctrlKey||e.metaKey||e.altKey||a===q)return;
    if(a&&a.tagName==='BUTTON'&&k==='ok')return;
    e.preventDefault();key(k)
  });
${editor.JS}
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){look(false);queue=[];clearTimeout(typing);clearInterval(rep)}
    else if(!remote.hidden)post('/state',{},connected)
  })
})();
</script></body></html>`;

module.exports = { PAGE };
