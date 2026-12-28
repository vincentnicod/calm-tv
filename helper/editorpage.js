// The part of the paired device's page that edits Home's settings (phonepage.js puts it in; editor.js checks and keeps what it sends).
// Changes stay on the device until "Save". "Show on the TV" lets Home draw them without keeping them.
const CSS = `
#edit{max-width:640px;margin:auto}#edit section{background:#ffffff0f;border-radius:24px;padding:4px 18px 18px;margin:0 0 16px}
#edit h2{margin:16px 0 10px;font-size:17px;color:#fbf7f2}#edit label{display:block;margin:12px 0 5px;color:#cbd6df;font-size:15px}
select{color:inherit;border:none;font:inherit;border-radius:16px;background:#ffffff16;width:100%;min-height:48px;padding:8px 14px;-webkit-appearance:none;appearance:none}
select option{color:#111}#edit input{margin:0;min-height:48px;font-size:17px;border-radius:16px}
.item{display:flex;align-items:center;min-height:52px;border-top:1px solid #ffffff14}.item span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.item button{width:46px;min-height:46px;margin-left:6px;border-radius:14px;padding:0}.add{margin-top:10px}#ehousehits button{width:68px}
.chips{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));grid-gap:8px}.chips button{min-height:48px;border-radius:16px}
.chips .on{background:#f8f6f1;color:#142234}.dot{display:inline-block;width:14px;height:14px;border-radius:50%;margin-right:8px;vertical-align:-1px}
#epics{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));grid-gap:10px;margin:10px 0}
#epics div{position:relative}#epics img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;background:#ffffff14}
#epics .row{grid-template-columns:1fr 1fr;margin-top:6px}#epics button{min-height:44px;border-radius:12px;padding:0;font-size:15px}#epics .on{background:#f8f6f1;color:#142234}
#ecanvas{width:100%;aspect-ratio:16/9;border-radius:14px;background:#000;touch-action:none;display:block}#ecrop input{width:100%;padding:0;background:none}
#bar{position:sticky;bottom:0;margin:0 -20px;padding:14px 20px calc(14px + env(safe-area-inset-bottom,0px));background:#101825;border-top:1px solid #ffffff1f;border-radius:24px 24px 0 0}
#bar p{margin:0 0 8px}#save{background:#f8f6f1;color:#142234}#clash{background:#5b3a22;border-radius:24px;padding:16px 18px;margin-bottom:12px}
#clash p{color:#fbf7f2}
.key{border-top:1px solid #ffffff14;padding:6px 0 14px}.key b{display:block;margin-top:8px;color:#fbf7f2}.key .in{border-left:3px solid #ffffff2b;padding-left:14px;margin-top:14px}
.key .in .item{border:none}.key p{margin:8px 0 0;font-size:15px}
`;
const HTML = `<section id="edit" hidden><div class="row" style="margin-bottom:18px"><button id="eback">Back to the remote</button></div>
<section><h2>Dock</h2><div id="edock"></div><select class="add" id="eadd" aria-label="Add an app to the dock"></select></section>
<section><h2>Apps</h2><label for="eapp">App</label><select id="eapp"></select><label for="ename">Name on Home</label><input id="ename" maxlength="40" autocomplete="off">
<label for="eicon">Icon</label><select id="eicon"></select><label for="ehide">On Home</label><select id="ehide"><option value="">Shown</option><option value="1">Hidden</option></select></section>
<section><h2>Design</h2><div class="chips" id="ethemes"></div><label>Accent colour</label><div class="chips" id="eaccents"></div></section>
<section><h2>Your pictures</h2><p>Behind any design. They stay on the TV and are not in a settings file. The place, date and camera in a photo are removed.</p>
<div id="epics"></div><button id="epicadd">Add a picture</button><input id="epicfile" type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Picture">
<div id="ecrop" hidden><canvas id="ecanvas" width="1920" height="1080" aria-label="The part of the picture that Home shows"></canvas>
<label for="ezoom">Size</label><input id="ezoom" type="range" min="100" max="400" value="100"><label for="ex">Left to right</label><input id="ex" type="range" min="0" max="100" value="50">
<label for="ey">Top to bottom</label><input id="ey" type="range" min="0" max="100" value="50"><div class="row"><button id="ecropno">Cancel</button><button id="ecropok">Add to the TV</button></div></div>
<div id="epicset"></div></section>
<section><h2>Top buttons</h2><div id="ebar"></div><select class="add" id="ebaradd" aria-label="Add a top button"></select></section>
<section><h2>Inputs</h2><label for="ehdmi">The HDMI card opens</label><select id="ehdmi"></select><div id="epins"></div></section>
<section><h2>Guest Wi-Fi</h2><p id="eguestis"></p><label for="egname">Network name</label><input id="egname" maxlength="32" autocomplete="off" autocapitalize="off" spellcheck="false">
<label for="egsec">Protection</label><select id="egsec"><option value="wpa">Password (WPA)</option><option value="open">Open, no password</option></select>
<div id="egpassbox"><label for="egpass">Password</label><input id="egpass" type="password" maxlength="64" autocomplete="new-password"></div>
<label for="eghide">The network</label><select id="eghide"><option value="">Shows its name</option><option value="1">Is hidden</option></select>
<div class="row" style="margin-top:14px"><button id="egoff">Remove</button><button id="egok">Keep on the TV</button></div></section>
<section><h2>Calendar</h2><p id="ecalis"></p><label for="ecal">Secret address (ICS)</label><input id="ecal" type="password" maxlength="2000" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://">
<label for="ecalt">The dashboard shows</label><select id="ecalt"><option value="1">Titles and times</option><option value="">Only when something is planned</option></select>
<div class="row" style="margin-top:14px"><button id="ecaloff">Remove</button><button id="ecalok">Keep on the TV</button></div></section>
<section><h2>Clock and screen</h2><div id="esimple"></div></section>
<section><h2>Dashboard</h2><p>A page of widgets, opened with its own button above the dock. Move them on the TV: hold OK on one.</p><div id="eboard"></div></section>
<section><h2>Actions</h2><p>One name for several steps: a scene of Home Assistant, a picture mode, an app. Home lists them behind the button Actions, which you add under Top buttons.</p><div id="eacts"></div>
<button id="eactnew">New action</button><div id="eactbox" hidden><label for="eactname">Name</label><input id="eactname" maxlength="40" autocomplete="off"><div id="eactsteps"></div>
<select class="add" id="eactadd" aria-label="Add a step"></select><p id="eactha"></p><label for="eactask">Before it runs</label><select id="eactask"><option value="">Run at once</option><option value="1">Ask on the TV</option></select><p>One with a script asks unless you choose otherwise: a script can do anything in your home. To start an action, give it to a remote button or put it among the top buttons.</p>
<div class="row" style="margin-top:14px"><button id="eactno">Cancel</button><button id="eactok">Keep on the TV</button></div></div></section>
<section id="ehousebox"><h2>At home</h2><p>Up to eight things of Home Assistant, seen and switched over the picture. Open them with a button of the remote, or from Switch. Anyone with the remote can use what you choose here. Locks, alarms and garage doors cannot be chosen, and a blind only when Home Assistant knows that it is one.</p><div id="ehouse"></div>
<label for="ehousefind" id="ehouselabel">Add something</label><input id="ehousefind" type="search" maxlength="60" autocomplete="off" placeholder="Search by name"><div id="ehousehits"></div><p id="ehouseis" role="status" aria-live="polite"></p></section>
<section id="ekeysbox"><h2>Remote buttons</h2><p>Teach a button on the TV first, under Customise → Remote buttons.</p><div id="ekeys"></div>
<button id="etry">Try the buttons</button><div id="etrybox" hidden><p id="etryis" role="status" aria-live="polite"></p>
<label for="etrykey">Without the remote</label><select id="etrykey"></select><label for="etryat">As if this were open</label><select id="etryat"></select>
<div class="row add"><button id="etry1">Press once</button><button id="etry2">Press twice</button><button id="etry3">Hold</button></div>
<p style="margin:14px 0">Nothing opens or changes. This only predicts what is set here, saved or not: it cannot check the other device, or whether an app will open. It ends by itself after a minute without a press.</p>
<button id="etryno">Stop trying</button></div></section>
<section><h2>Copies</h2><p>A file with these settings, to keep or to restore later. Logins, VPN keys and Live TV sources are never in it.</p>
<div class="row"><button id="eexport">Save a file</button><button id="eimport">Read a file</button></div><input id="efile" type="file" accept=".json,application/json" hidden aria-label="Settings file">
<div id="ecopies"></div></section>
<div id="clash" hidden></div>
<div id="bar"><p role="status" id="estatus" aria-live="polite"></p><div class="row"><button id="eshow">Show on the TV</button><button id="ecancel">Undo changes</button><button id="save">Save</button></div></div></section>`;
// runs inside the page's own function: el, post, expired and status are its
const JS = `
  var ed=null,base=null,draft=null,showing=false,fromFile=false;
  function clone(v){return JSON.parse(JSON.stringify(v))}
  function say(t){el('estatus').textContent=t||''}
  function appName(id){
    if(id==='__hdmi')return'HDMI';if(id==='__live')return'Live TV';if(id==='__quick')return'Quick settings';if(id==='__switch')return'Switch';if(id.indexOf('__act.')===0)return actName(id.slice(6));
    var t=(draft.tiles||{})[id];if(t&&t.label)return t.label;
    for(var i=0;i<ed.apps.length;i++)if(ed.apps[i].id===id)return ed.apps[i].title;return id
  }
  // named actions, as a button of the remote (__act.id) or at the top of Home (act.id)
  function actName(id){var a=ed.actions.filter(function(a){return a.id===id})[0];return a?a.name:'Removed action'}
  function barName(b){return(b.action||'').indexOf('act.')===0?actName(b.action.slice(4)):b.label}
  function same(a,b){return JSON.stringify(a)===JSON.stringify(b)}
  function options(box,list,value){
    box.textContent='';
    list.forEach(function(o){var e=document.createElement('option');e.value=o[0];e.textContent=o[1];if(o[0]===value)e.selected=true;box.appendChild(e)})
  }
  function touched(){
    var dirty=!same(draft,base);
    el('save').disabled=el('ecancel').disabled=!dirty;el('eshow').disabled=!dirty&&!showing;
    el('eshow').textContent=showing?'Stop showing':'Show on the TV';
    if(showing&&dirty)preview()
  }
  // a list whose rows move up, down and away
  function rows(box,list,name,changed){
    box.textContent='';
    list.forEach(function(v,i){
      var r=document.createElement('div'),s=document.createElement('span');r.className='item';s.textContent=name(v);r.appendChild(s);
      [['↑','up',i>0],['↓','down',i<list.length-1],['×','out of the list',true]].forEach(function(b,k){
        var e=document.createElement('button');e.textContent=b[0];e.disabled=!b[2];e.setAttribute('aria-label',name(v)+' '+b[1]);
        e.onclick=function(){
          list.splice(i,1);if(k<2)list.splice(k?i+1:i-1,0,v);changed();draw();
          var again=box.children[k<2?(k?i+1:i-1):Math.min(i,list.length-1)];
          if(again){var f=again.children[k+1];(f.disabled?again.children[k===0?2:k===1?1:3]:f).focus()}
        };
        r.appendChild(e)
      });
      box.appendChild(r)
    })
  }
  function chips(box,list,value,act){
    box.textContent='';
    list.forEach(function(o){
      var b=document.createElement('button');b.className=o[1]===value?'on':'';b.setAttribute('aria-pressed',o[1]===value);
      if(o[2]){var d=document.createElement('i');d.className='dot';d.style.background=o[2];b.appendChild(d)}
      b.appendChild(document.createTextNode(o[0]));b.onclick=function(){act(o[1]);draw()};box.appendChild(b)
    })
  }
  var SIMPLE=[['clock','Clock',[['auto','As the TV'],['24','24 hours'],['12','12 hours']]],['idle','Quiet screen',[['3','After 3 minutes'],['10','After 10 minutes'],['off','Never']]],
    ['night','Darker at night',[['on','On'],['off','Off']]],['pointer','Pointer on Home',[['on','On'],['off','Off']]],['place','City, for the light of the day',null,'none','No city'],['weather','Weather',null,'off','Off'],
    ['sort','All apps in the order of',[['alpha','the alphabet'],['usage','their use']]]];
  function draw(){
    var c=draft,shown=c.topbar||ed.shown,apps=ed.apps.map(function(a){return[a.id,appName(a.id)]}).sort(function(a,b){return a[1].localeCompare(b[1])});
    rows(el('edock'),c.dock=c.dock||[],appName,function(){});
    options(el('eadd'),[['','Add an app…']].concat(c.dock.length<8?[['__hdmi','HDMI']].concat(c.liveTv===false?[]:[['__live','Live TV']],apps).filter(function(a){return c.dock.indexOf(a[0])<0}):[]),'');
    var id=el('eapp').value||(apps[0]||[''])[0];options(el('eapp'),apps,id);
    var tile=(c.tiles||{})[id]||{};
    if(document.activeElement!==el('ename'))el('ename').value=tile.label||'';
    el('ename').placeholder=(ed.apps.filter(function(a){return a.id===id})[0]||{}).title||'';
    options(el('eicon'),ed.icons.map(function(i){return[i,i?i.charAt(0).toUpperCase()+i.slice(1):'Its own']}),tile.icon||'');
    el('ehide').value=(c.hidden||[]).indexOf(id)>=0?'1':'';
    var theme=c.theme||{id:'classic',accent:''};
    chips(el('ethemes'),ed.themes.map(function(t){return[t.name,t.id]}),theme.id,function(v){c.theme={id:v,accent:''}});
    chips(el('eaccents'),ed.accents.map(function(a){return[a[0],a[1],a[1]]}),theme.accent||'',function(v){c.theme={id:theme.id,accent:v}});
    var bar=shown.slice();
    rows(el('ebar'),bar,barName,function(){c.topbar=bar});
    options(el('ebaradd'),[['',bar.length<12?'Add a button…':'The bar is full (12). Remove one first.']].concat(bar.length<12?ed.presets.filter(function(p){return(p.action!=='dashboard'||(c.dashboard||{}).on)&&(p.action!=='house'||(ed.house||[]).length>0)&&!bar.some(function(b){return b.action?b.action===p.action:b.app===p.app})}).map(function(p){return['p'+ed.presets.indexOf(p),p.label]}).concat(ed.actions.filter(function(a){return!bar.some(function(b){return b.action==='act.'+a.id})}).map(function(a){return['n'+a.id,'Action: '+a.name]}),apps.map(function(a){return['a'+a[0],a[1]]})):[]),'');
    options(el('ehdmi'),[['auto','The device that is on']].concat([1,2,3,4].map(function(n){return[String(n),'HDMI '+n]})),c.hdmi||'auto');
    el('epins').textContent='';
    ed.inputs.forEach(function(p){
      var on=(c.pinnedInputs||[]).some(function(x){return x.id===p.id}),r=document.createElement('div'),s=document.createElement('span'),b=document.createElement('button');
      r.className='item';s.textContent=p.label+' among the apps';b.textContent=on?'✓':'–';b.setAttribute('aria-pressed',on);b.setAttribute('aria-label',p.label+' among the apps');
      b.onclick=function(){
        c.pinnedInputs=(c.pinnedInputs||[]).filter(function(x){return x.id!==p.id});
        if(!on)c.pinnedInputs.push({id:p.id,label:p.label,port:+p.id.replace(/^.*hdmi/,'')});
        else c.dock=c.dock.filter(function(x){return x!==p.id});draw()
      };
      r.appendChild(s);r.appendChild(b);el('epins').appendChild(r)
    });
    el('esimple').textContent='';
    drawPictures();
    var towns=Object.keys(ed.cities).map(function(k){return[k,ed.cities[k]]});
    SIMPLE.forEach(function(f){
      var list=f[2]||[[f[3],f[4]]].concat(towns);
      el('esimple').appendChild(choose(f[1],list,c[f[0]]||(f[0]==='night'?'on':list[0][0]),function(v){c[f[0]]=v}))
    });
    [['contrast','strong','Contrast on Home','Stronger'],['focus','clear','Selection on Home','Clearer'],['text','large','Text on Home','Larger']].forEach(function(f){
      var e=c.easier||{};
      el('esimple').appendChild(choose(f[2],[['','Normal'],[f[1],f[3]]],e[f[0]]===f[1]?f[1]:'',function(v){
        var n={};for(var k in e)n[k]=e[k];
        if(v)n[f[0]]=v;else delete n[f[0]];
        if(Object.keys(n).length)c.easier=n;else delete c.easier
      }))
    });
    el('esimple').appendChild(choose('Live TV',[['1','On'],['','Off']],c.liveTv===false?'':'1',function(v){c.liveTv=!!v}));
    drawBoard();
    var keys=Object.keys(c.buttons||{});el('ekeysbox').hidden=!keys.length&&!Object.keys(base.buttons||{}).length;el('ekeys').textContent='';
    keys.forEach(function(k){el('ekeys').appendChild(drawKey(k,apps))});
    if(trying&&!same(trying.map,tryMap()))endTry('Try the buttons again: what they do has changed.');
    el('etry').hidden=!!trying||!keys.length||!ed.keys.length;
    touched()
  }
  // ---- the dashboard: on or off, and which widgets. One that is new has no place yet, Home finds one
  function drawBoard(){
    var c=draft,d=c.dashboard||{on:false},box=el('eboard'),list=d.widgets||ed.widgets.shown.map(function(k){return{kind:k}});
    box.textContent='';
    box.appendChild(choose('Dashboard',[['','Off'],['1','On']],d.on?'1':'',function(v){
      var bar=(c.topbar||ed.shown).slice(),mine=function(b){return b.action==='dashboard'};
      if(!v)bar=bar.filter(function(b){return!mine(b)});
      else if(!bar.some(mine)){
        if(bar.length>=12)return say('The top bar has 12 buttons already, and the dashboard needs one. Remove a button first.');
        bar=bar.concat(ed.presets.filter(mine))
      }
      if(!v&&same(bar,ed.shown))delete c.topbar;else c.topbar=bar;
      d.on=!!v;c.dashboard=d
    }));
    if(!d.on)return;
    ed.widgets.kinds.forEach(function(k){
      var on=list.some(function(w){return w.kind===k[0]}),r=document.createElement('div'),s=document.createElement('span'),b=document.createElement('button');
      r.className='item';s.textContent=k[1];b.textContent=on?'✓':'–';b.setAttribute('aria-pressed',on);b.setAttribute('aria-label',k[1]+' on the dashboard');
      b.onclick=function(){d.widgets=on?list.filter(function(w){return w.kind!==k[0]}):list.concat([{kind:k[0]}]);draw()};
      r.appendChild(s);r.appendChild(b);box.appendChild(r);
      if(on&&k[0]==='world'){
        var row=document.createElement('div'),at=d.clocks||ed.widgets.clocks;row.className='chips';row.style.margin='12px 0';box.appendChild(row);
        ed.widgets.zones.forEach(function(z){
          var c=document.createElement('button'),has=at.indexOf(z[0])>=0;c.textContent=z[1];c.className=has?'on':'';c.setAttribute('aria-pressed',has);
          c.disabled=!has&&at.length>=9;c.onclick=function(){d.clocks=has?at.filter(function(x){return x!==z[0]}):at.concat([z[0]]);draw()};row.appendChild(c)
        })
      }
    })
  }
  // ---- a taught button of the remote: one press, a second quick one, held, and other uses while one app is open
  var DOES=[['__quick','Quick settings'],['__switch','Switch'],['__inputs','Inputs'],['__network','Network'],['__house','At home'],['__screen','Screen off, sound on'],['__pointer','Pointer on Home on or off']];
  var PRESS={single:'Pressed once',double:'Pressed twice',long:'Held'};
  function placeName(id){return id==='hdmi'?'any HDMI device':id==='live'?'Live TV':appName(id).replace(/^com\.webos\.app\.hdmi/,'HDMI ')}
  function noteText(n){
    var where=n.app?' While '+placeName(n.app)+' is open.':'';
    return{same:(PRESS[n.slot]||'')+' does the same as pressing once.'+where,gone:n.slot?PRESS[n.slot]+': this app or action is no longer on the TV.'+where:placeName(n.app||'')+' is not on the TV.',taken:'Calm uses this button itself now, so it does not open its app.',
      waits:'Pressing once takes a moment longer, in case a second press follows.',cec:'Devices on HDMI no longer get this button.',live:'Live TV no longer gets this button.'}[n.what]||''
  }
  function drawKey(k,apps){
    var c=draft,box=document.createElement('div'),b=document.createElement('b'),all=c.presses=c.presses||{},p=all[k]||{},at=p.apps||{},name='Button '+k;
    var inputs=ed.inputs.map(function(i){return[i.id,i.label]}),does=DOES.concat(ed.actions.map(function(a){return['__act.'+a.id,'Action: '+a.name]}),inputs,apps);
    // one that was removed is still what the button has
    [c.buttons[k],p.double,p.long].concat(Object.keys(at).map(function(id){return[at[id].single,at[id].double,at[id].long]}).reduce(function(x,y){return x.concat(y)},[])).forEach(function(id){if((id||'').indexOf('__act.')===0&&!does.some(function(o){return o[0]===id}))does.push([id,appName(id)])});
    function keep(){if(p.apps&&!Object.keys(p.apps).length)delete p.apps;if(Object.keys(p).length)all[k]=p;else delete all[k]}
    function put(o,slot,v){if(v)o[slot]=v;else delete o[slot];keep()}
    box.className='key';b.textContent=name;box.appendChild(b);
    function add(to,label,list,value,act){var l=choose(label,list,value||'',act);l.firstChild.data=label.replace(name+' ','');to.appendChild(l)}
    add(box,name+' Pressed once',[['','Give it back to the TV']].concat(does),c.buttons[k],function(v){if(v)c.buttons[k]=v;else{delete c.buttons[k];delete all[k]}});
    add(box,name+' Pressed twice',[['','Nothing']].concat(does),p.double,function(v){put(p,'double',v)});
    add(box,name+' Held',[['','Nothing']].concat(does),p.long,function(v){put(p,'long',v)});
    Object.keys(at).forEach(function(id){
      var r=document.createElement('div'),h=document.createElement('div'),s=document.createElement('span'),x=document.createElement('button'),lg=at[id]==='__lg',w=name+' in '+placeName(id);
      r.className='in';h.className='item';s.textContent='While '+placeName(id)+' is open';x.textContent='×';x.setAttribute('aria-label',w+' remove');x.onclick=function(){delete at[id];keep();draw()};
      h.appendChild(s);h.appendChild(x);r.appendChild(h);
      add(r,w,[['1','The button belongs to it'],['','The button has other uses']],lg?'1':'',function(v){at[id]=v?'__lg':{};keep()});r.lastChild.firstChild.data='';
      if(!lg)['single','double','long'].forEach(function(slot){add(r,w+' '+PRESS[slot],[['','As everywhere else']].concat(does),at[id][slot],function(v){put(at[id],slot,v);if(!Object.keys(at[id]).length)delete at[id];keep()});r.lastChild.firstChild.data=PRESS[slot]});
      box.appendChild(r)
    });
    if(Object.keys(at).length<8){
      var sel=document.createElement('select');sel.className='add';sel.style.marginTop='14px';sel.setAttribute('aria-label',name+' in one app');
      options(sel,[['','Something else while one app is open…'],['hdmi','Any HDMI device'],['live','Live TV']].concat(inputs,apps).filter(function(o){return!at[o[0]]}),'');
      sel.onchange=function(){p.apps=at;at[sel.value]='__lg';keep();draw()};box.appendChild(sel)
    }
    var old=ed.keys.filter(function(x){return x.code===k})[0];
    if(old&&same(all[k]||{},(base.presses||{})[k]||{})&&c.buttons[k]===(base.buttons||{})[k])old.notes.forEach(function(n){var t=document.createElement('p');t.textContent=noteText(n);box.appendChild(t)});
    return box
  }
  // ---- the buttons tried: the TV says what each press leads to and does none of it (presses.js). Asked every second: without a question the
  // TV ends it, so a phone that is gone does not keep the buttons
  var trying=null;
  function tryMap(){return clone([draft.buttons||{},draft.presses||{}])}
  function doesName(id){for(var i=0;i<DOES.length;i++)if(DOES[i][0]===id)return DOES[i][1];return placeName(id)}
  function askTry(more){
    var t=trying,b={op:'try',try:t.id||true};
    if(!t.id){b.buttons=t.map[0];b.presses=t.map[1]}
    for(var k in more)b[k]=more[k];
    clearTimeout(t.timer);
    post('/settings',b,function(code,r){
      if(t!==trying){if(!t.id&&r&&r.try)post('/settings',{op:'try',try:r.try.id,stop:true},function(){});return}
      if(code===401){trying=null;return expired()}
      if(code===429){t.timer=setTimeout(function(){askTry(more)},1100);return}
      if(code!==200||!r.try)return endTry(r&&r.error==='teaching'?'A button is being taught on the TV. Try again when that is done.':r&&r.ended==='other'?'The buttons are being tried somewhere else now.':'The test has ended. The remote works as usual.');
      t.id=r.try.id;
      var l=r.try.last,name=l&&'Button '+l.code+', '+PRESS[l.slot].toLowerCase()+': ',is=!l?(r.try.blind?'The TV cannot read its remote now. Choose a button here.':r.try.ready?'Press a taught button of the TV’s remote, or choose one here.':'One moment…')
        :l.taken?name+'Calm uses this button itself now.':name+(l.own?'the button’s own function':doesName(l.id))+'. Rule: '+(l.place?'while '+placeName(l.place)+' is open.':'everywhere.');
      if(el('etryis').textContent!==is)el('etryis').textContent=is;
      clearTimeout(t.timer);t.timer=setTimeout(askTry,1000)
    })
  }
  function endTry(text){
    var t=trying,focus=el('etrybox').contains(document.activeElement);if(!t)return;
    trying=null;clearTimeout(t.timer);if(t.id)post('/settings',{op:'try',try:t.id,stop:true},function(){});
    el('etrybox').hidden=true;el('ekeys').hidden=el('etry').hidden=false;if(focus)el('etry').focus();say(text)
  }
  el('etry').onclick=function(){
    var at=[['','What is open now']],p=draft.presses||{};
    Object.keys(p).forEach(function(k){Object.keys(p[k].apps||{}).forEach(function(id){if(!at.some(function(o){return o[0]===id}))at.push([id,placeName(id)])})});
    options(el('etrykey'),Object.keys(draft.buttons).map(function(k){return[k,'Button '+k+' · '+doesName(draft.buttons[k])]}),'');options(el('etryat'),at,'');
    trying={map:tryMap()};el('etryis').textContent='One moment…';say('');
    el('ekeys').hidden=el('etry').hidden=true;el('etrybox').hidden=false;el('etryno').focus();el('ekeysbox').scrollIntoView();askTry()
  };
  el('etryno').onclick=function(){endTry('')};
  el('etryat').onchange=function(){if(trying.id)askTry({front:this.value})};
  ['single','double','long'].forEach(function(slot,i){el('etry'+(i+1)).onclick=function(){if(trying.id)askTry({front:el('etryat').value,code:el('etrykey').value,slot:slot})}});
  // ---- the Wi-Fi for guests: kept at once, not with Save, and its password never comes back here
  function drawGuest(){
    var g=ed.guest;
    el('eguestis').textContent=g?'On the TV: '+g.name+(g.security==='open'?', open':', password ••••••••')+'. Home shows it as a code under Customise → Guest Wi-Fi.'
      :'Home can show a code that guests scan to join. Use a network for guests, not the one of your own devices.';
    el('egname').value=g?g.name:'';el('egpass').value='';el('egpass').placeholder=g&&g.security!=='open'?'unchanged':'';el('egsec').value=g?g.security:'wpa';el('eghide').value=g&&g.hidden?'1':'';
    el('egoff').disabled=!g;el('egpassbox').hidden=el('egsec').value==='open'
  }
  el('egsec').onchange=function(){el('egpassbox').hidden=this.value==='open'};
  el('egok').onclick=function(){
    edit({op:'guest',guest:{name:el('egname').value,password:el('egpass').value,security:el('egsec').value,hidden:!!el('eghide').value}},function(r){ed.guest=r.guest;drawGuest();say('The guest Wi-Fi is on the TV.')})
  };
  el('egoff').onclick=function(){edit({op:'guest',guest:null},function(){ed.guest=null;drawGuest();say('The guest Wi-Fi is no longer on the TV.')})};
  // ---- the calendar: the same, its address is a secret
  function drawCalendar(){
    var c=ed.calendar;
    el('ecalis').textContent=c?'On the TV: a calendar from '+c.host+'. Add the Calendar widget to the dashboard to see it.'
      :'For the dashboard. Google, Apple, Outlook and others give a calendar a secret address: look for "ICS" or "iCal" in its settings. Whoever has it can read the calendar.';
    el('ecal').value='';el('ecal').placeholder=c?'unchanged':'https://';el('ecalt').value=!c||c.titles?'1':'';el('ecaloff').disabled=!c
  }
  el('ecalok').onclick=function(){
    edit({op:'calendar',calendar:{address:el('ecal').value.trim(),titles:!!el('ecalt').value}},function(r){ed.calendar=r.calendar;drawCalendar();say('The calendar is on the TV.')})
  };
  el('ecaloff').onclick=function(){edit({op:'calendar',calendar:null},function(){ed.calendar=null;drawCalendar();say('The calendar is no longer on the TV.')})};
  // ---- the named actions: kept one by one, at once
  var act=null,offers=null,asked=false; // asked: somebody chose whether it asks
  function words(v){return String(v).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' ').toLowerCase()}
  function stepText(s){
    if(s.do==='ha')return(s.id.indexOf('script.')===0?'Script: ':'Scene: ')+s.name;
    if(s.do==='app')return'Open '+s.name;
    if(s.do==='screen')return'Screen off, sound on';
    if(s.do==='sleep')return'Sleep timer: '+(s.value==='off'?'off':s.value+' minutes');
    return(s.do==='picture'?'Picture: ':'Sound: ')+words(s.value)
  }
  function drawActions(){
    var box=el('eacts');box.textContent='';el('eactbox').hidden=!act;el('eactnew').hidden=!!act;
    ed.actions.forEach(function(a){
      var r=document.createElement('div'),s=document.createElement('span'),b=document.createElement('button'),x=document.createElement('button'),p=document.createElement('p');
      r.className='item';s.textContent=a.name;b.textContent='Edit';b.setAttribute('aria-label','Edit '+a.name);x.textContent='×';x.setAttribute('aria-label','Remove '+a.name);
      b.onclick=function(){openAction(clone(a))};x.onclick=function(){edit({op:'action',drop:a.id},function(r){ed.actions=r.actions;draw();drawActions();say(a.name+' is removed.')})};
      r.appendChild(s);r.appendChild(b);r.appendChild(x);box.appendChild(r);
      p.textContent=a.steps.map(stepText).join(' → ')+(a.ask?'. Asks first.':'. Runs at once.');box.appendChild(p)
    });
    if(act)drawAction()
  }
  function openAction(a){
    act=a;el('eactname').value=a.name;el('eactask').value=a.ask?'1':'';asked=!!a.id;drawActions();
    if(!offers)edit({op:'offers'},function(r){offers=r;if(act)drawAction()})
  }
  function drawAction(){
    if(!asked)el('eactask').value=act.steps.some(function(s){return s.do==='ha'&&s.id.indexOf('script.')===0})?'1':'';
    var box=el('eactsteps'),list=[['','Add a step...']],o=offers||{picture:[],sound:[],sleep:[],scenes:[]};box.textContent='';
    act.steps.forEach(function(s,i){
      var r=document.createElement('div'),t=document.createElement('span'),x=document.createElement('button');r.className='item';t.textContent=(i+1)+'. '+stepText(s);
      x.textContent='×';x.setAttribute('aria-label','Remove step '+(i+1));x.onclick=function(){act.steps.splice(i,1);drawAction()};r.appendChild(t);r.appendChild(x);box.appendChild(r)
    });
    var add=function(s){list.push([JSON.stringify(s),stepText(s)])};
    o.scenes.forEach(function(s){add({do:'ha',id:s.id,name:s.name})});
    ['picture','sound','sleep'].forEach(function(k){(o[k]||[]).forEach(function(v){add({do:k,value:v})})});
    add({do:'screen'});ed.apps.forEach(function(a){add({do:'app',id:a.id,name:a.title})});
    options(el('eactadd'),list,'');el('eactadd').disabled=act.steps.length>=6;
    el('eactha').textContent=!offers?'Reading what the TV offers...':o.ha==='none'?'Scenes appear here once Home Assistant is connected, in the manager on the TV.':o.ha==='failed'?'Home Assistant does not answer, so its scenes are missing here.':''
  }
  el('eactnew').onclick=function(){openAction({name:'',ask:false,steps:[]})};
  el('eactadd').onchange=function(){if(this.value){act.steps.push(JSON.parse(this.value));drawAction()}};
  el('eactask').onchange=function(){asked=true};
  el('eactno').onclick=function(){act=null;drawActions()};
  el('eactok').onclick=function(){
    act.name=el('eactname').value.trim();act.ask=!!el('eactask').value;
    if(!act.name||!act.steps.length)return say('An action needs a name and a step.');
    edit({op:'action',action:act},function(r){ed.actions=r.actions;act=null;draw();drawActions();say('The action is on the TV.')})
  };
  // ---- the panel "At home": what is on it, kept one by one, at once. The list of everything is only asked for when somebody searches
  var things=null,asking=0,KIND={light:'Light',switch:'Switch',fan:'Fan',climate:'Heating',scene:'Scene',script:'Script',sensor:'Sensor',sign:'Sensor',blind:'Blind',speaker:'Speaker'};
  function drawHouse(){
    if(!ed)return;
    var box=el('ehouse'),hits=el('ehousehits'),find=el('ehousefind').value.trim().toLowerCase(),mine=ed.house||[],n=0;box.textContent='';hits.textContent='';el('ehousebox').hidden=!ed.house;
    function line(to,text,buttons){
      var r=document.createElement('div'),s=document.createElement('span');r.className='item';s.textContent=text;r.appendChild(s);
      buttons.forEach(function(b){var x=document.createElement('button');x.textContent=b[0];x.setAttribute('aria-label',b[1]+' '+text);x.onclick=b[2];r.appendChild(x)});to.appendChild(r)
    }
    function change(o,said){return function(){o.op='house';edit(o,function(r){ed.house=r.house;draw();drawHouse();say(said)})}}
    mine.forEach(function(x,i){line(box,x.name,(i?[['↑','Move up',change({do:'up',id:x.id},x.name+' moved up.')]]:[]).concat([['×','Remove',change({do:'drop',id:x.id},x.name+' is off the panel.')]]))});
    var full=mine.length>=8;el('ehousefind').hidden=el('ehouselabel').hidden=full;
    if(things&&find&&!full)things.things.filter(function(x){return(x.name+' '+x.id).toLowerCase().indexOf(find)>=0&&!mine.some(function(m){return m.id===x.id})}).forEach(function(x){
      if(++n<=12)line(hits,x.name+' · '+KIND[x.kind],[['Add','Add',change({do:'add',id:x.id,name:x.name},x.name+' is on the panel.')]])
    });
    el('ehouseis').textContent=full?'The panel is full (8). Remove one first.':asking?'Asking Home Assistant…':!things?'':things.ha==='none'?'Connect Home Assistant first: on the TV, in the manager under Home Assistant.':things.ha==='refused'?'Home Assistant refused the access token.':things.ha!=='ok'?'Home Assistant does not answer.':find&&!n?'Nothing with that name.':n>12?(n-12)+' more. Type more of the name.':''
  }
  function readThings(){if(Date.now()-asking<20000||things&&things.ha==='ok')return;asking=Date.now();drawHouse();edit({op:'things'},function(r){asking=0;things=r;if(ed)drawHouse()})}
  el('ehousefind').onfocus=readThings;el('ehousefind').oninput=function(){if(!things)readThings();drawHouse()};
  function choose(title,list,value,act){
    var l=document.createElement('label'),s=document.createElement('select');l.textContent=title;s.setAttribute('aria-label',title);options(s,list,value);
    s.onchange=function(){act(s.value);draw()};l.appendChild(s);return l
  }
  // ---- the person's own pictures
  var thumbs={},source=null;
  function drawPictures(){
    var c=draft,set=c.pictures||{on:true,show:[],every:'day',contrast:'normal'},box=el('epics'),keep=document.activeElement&&document.activeElement.getAttribute('aria-label');
    function change(o){c.pictures={on:set.on,show:set.show,every:set.every,contrast:set.contrast};for(var k in o)c.pictures[k]=o[k];draw()}
    box.textContent='';el('epicset').textContent='';
    ed.pictures.forEach(function(id,i){
      var d=document.createElement('div'),img=document.createElement('img'),row=document.createElement('div'),use=document.createElement('button'),del=document.createElement('button'),on=set.show.indexOf(id)>=0,name='Picture '+(i+1);
      img.alt=name;row.className='row';use.textContent=on?'✓ Shown':'Show';use.className=on?'on':'';use.setAttribute('aria-pressed',on);use.setAttribute('aria-label',name+' on Home');del.textContent='Remove';del.setAttribute('aria-label',name+' remove');
      use.onclick=function(){change({on:on?set.show.length>1&&set.on:true,show:on?set.show.filter(function(x){return x!==id}):set.show.concat([id])})};
      del.onclick=function(){
        if(del.textContent==='Remove'){del.textContent='Sure?';return setTimeout(function(){del.textContent='Remove'},4000)}
        edit({op:'drop',id:id},function(){
          ed.pictures=ed.pictures.filter(function(x){return x!==id});
          [base,draft].forEach(function(v){if(v.pictures)v.pictures.show=v.pictures.show.filter(function(x){return x!==id})});
          if(thumbs[id])URL.revokeObjectURL(thumbs[id]);delete thumbs[id];draw();say('The picture is no longer on the TV.')
        })
      };
      d.appendChild(img);row.appendChild(use);row.appendChild(del);d.appendChild(row);box.appendChild(d);thumb(id,img)
    });
    if(keep)[].forEach.call(box.querySelectorAll('button'),function(b){if(b.getAttribute('aria-label')===keep)b.focus()});
    el('epicadd').disabled=ed.pictures.length>=ed.room;el('epicadd').textContent=ed.pictures.length>=ed.room?'Remove one to add another':'Add a picture';
    if(!set.show.length)return;
    var more=el('epicset');
    more.appendChild(choose('Pictures on Home',[['1','On'],['','Off']],set.on?'1':'',function(v){change({on:!!v})}));
    if(set.show.length>1)more.appendChild(choose('The next picture',[['day','Every day'],['hour','Every hour'],['off','Stay with the first one']],set.every,function(v){change({every:v})}));
    more.appendChild(choose('Readable text',[['soft','Soft: more of the picture'],['normal','Normal'],['strong','Strong: darker picture']],set.contrast,function(v){change({contrast:v})}))
  }
  function thumb(id,img){
    if(thumbs[id]){img.src=thumbs[id];return}
    var q=new XMLHttpRequest();q.open('POST','/settings');q.setRequestHeader('Content-Type','application/json');q.responseType='blob';q.timeout=15000;
    q.onload=function(){
      if(q.status===429)return setTimeout(function(){if(ed)thumb(id,img)},1100);
      if(q.status===200){if(!thumbs[id])thumbs[id]=URL.createObjectURL(q.response);img.src=thumbs[id]}
    };
    q.send(JSON.stringify({op:'picture',id:id}))
  }
  // the largest 16:9 part, made smaller by the size and moved by the two others
  function part(){
    var z=el('ezoom').value/100,w=source.naturalWidth,h=source.naturalHeight,pw=Math.min(w,h*16/9)/z,ph=pw*9/16;
    return{x:(w-pw)*el('ex').value/100,y:(h-ph)*el('ey').value/100,w:pw,h:ph}
  }
  function drawCrop(){
    if(!source)return;var r=part(),c=el('ecanvas').getContext('2d');c.imageSmoothingQuality='high';c.fillStyle='#000';c.fillRect(0,0,1920,1080);
    c.drawImage(source,r.x,r.y,r.w,r.h,0,0,1920,1080)
  }
  function closeCrop(){if(source)URL.revokeObjectURL(source.src);source=null;el('ecrop').hidden=true;el('epicadd').hidden=false}
  el('epicadd').onclick=function(){el('epicfile').click()};
  el('epicfile').onchange=function(){
    var f=this.files[0],img=new Image();this.value='';if(!f)return;
    img.onerror=function(){URL.revokeObjectURL(img.src);say('This picture cannot be read here. Try a JPEG or PNG.')};
    img.onload=function(){
      if(img.naturalWidth<640||img.naturalHeight<360){URL.revokeObjectURL(img.src);return say('This picture is too small for a TV.')}
      closeCrop();source=img;el('ezoom').value=100;el('ex').value=el('ey').value=50;el('ecrop').hidden=false;el('epicadd').hidden=true;say('');drawCrop();el('ecrop').scrollIntoView({block:'center'})
    };
    img.src=URL.createObjectURL(f)
  };
  el('ezoom').oninput=el('ex').oninput=el('ey').oninput=drawCrop;
  el('ecropno').onclick=closeCrop;
  // moving the picture with a finger
  var held=null;
  el('ecanvas').onpointerdown=function(e){held={x:e.clientX,y:e.clientY,l:+el('ex').value,t:+el('ey').value};this.setPointerCapture(e.pointerId)};
  el('ecanvas').onpointermove=function(e){
    if(!held||!source)return;var r=part(),k=r.w/this.clientWidth,fx=source.naturalWidth-r.w,fy=source.naturalHeight-r.h;
    if(fx>1)el('ex').value=held.l-(e.clientX-held.x)*k/fx*100;if(fy>1)el('ey').value=held.t-(e.clientY-held.y)*k/fy*100;drawCrop()
  };
  el('ecanvas').onpointerup=el('ecanvas').onpointercancel=function(){held=null};
  // drawn again as a new JPEG: nothing of the file itself is sent
  el('ecropok').onclick=function(){
    say('Sending the picture…');var b=this,quality=[0.86,0.74,0.6];b.disabled=true;
    (function attempt(n){
      el('ecanvas').toBlob(function(blob){
        if(blob&&blob.size>1400000&&n<2)return attempt(n+1);
        var q=new XMLHttpRequest();q.open('POST','/picture');q.setRequestHeader('Content-Type','image/jpeg');q.timeout=60000;q.responseType='json';
        q.onerror=q.ontimeout=function(){b.disabled=false;say('TV unavailable. Check the connection.')};
        q.onload=function(){
          b.disabled=false;var r=q.response||{};
          if(q.status===401)return expired();
          if(!r.id)return say(q.status===403?'Not allowed for this device. Change it in the TV manager.':{full:'The TV keeps '+ed.room+' pictures. Remove one first.',space:'There is no room left on the TV.'}[r.error]||'The TV did not take this picture.');
          if(ed.pictures.indexOf(r.id)<0)ed.pictures.push(r.id);
          var set=draft.pictures||{on:true,show:[],every:'day',contrast:'normal'};
          draft.pictures={on:true,show:set.show.filter(function(x){return x!==r.id}).concat([r.id]),every:set.every,contrast:set.contrast};
          closeCrop();draw();say('The picture is on the TV. Save to show it on Home.')
        };
        q.send(blob)
      },'image/jpeg',quality[n])
    })(0)
  };
  function tileEdit(key,value){
    var id=el('eapp').value,t=draft.tiles=draft.tiles||{},o=t[id]||{};
    if(value)o[key]=value;else delete o[key];
    if(Object.keys(o).length)t[id]=o;else delete t[id];
    if(!Object.keys(t).length&&!base.tiles)delete draft.tiles
  }
  function edit(data,cb,again){
    post('/settings',data,function(code,r){
      // more than the TV takes in a second: once more, it was not carried out
      if(code===429&&!(again>2))return setTimeout(function(){edit(data,cb,(again||0)+1)},1100);
      if(code===401)return expired();
      if(code===403)return say('Not allowed for this device. Change it in the TV manager.');
      if(code!==200)return say('TV unavailable. Check the connection.');
      if(r.error==='native')return say('Only the native Calm Home can be edited here. It is not installed.');
      if(r.error==='front')return say('Open Home on the TV to see it there.');
      if(r.error==='partial'){
        copies();
        return say('Some changes remain. Check '+named(r.remaining)+'. Restore the copy made before this edit under Copies.');
      }
      if(r.error)return say(ERRORS[r.error]||'Not saved: '+r.error);
      cb(r)
    })
  }
  function openEditor(){
    el('look')&&look(false);status.textContent='';remote.hidden=true;el('edit').hidden=false;say('Reading the settings…');el('bar').hidden=false;scrollTo(0,0);
    copies();
    edit({op:'get'},function(r){fromFile=false;ed=r;base=r.config;base.dock=base.dock||[];draft=clone(base);showing=false;say('');el('clash').hidden=true;act=offers=things=null;asking=0;el('ehousefind').value='';draw();drawGuest();drawCalendar();drawActions();drawHouse()})
  }
  function closeEditor(){endTry('');if(showing)edit({op:'cancel'},function(){});showing=false;ed=null;el('edit').hidden=true;remote.hidden=false;status.textContent=ready}
  var later=0;
  function preview(){
    clearTimeout(later);
    later=setTimeout(function(){if(showing)edit({op:'preview',config:draft},function(){say('On the TV now, not saved. It ends after two minutes or with a button of the remote.')})},250)
  }
  function save(prefer){
    say('Saving…');
    edit({op:'save',base:base,config:draft,prefer:prefer||{},restore:fromFile},function(r){
      if(r.conflicts)return clash(r,prefer||{});
      el('clash').hidden=true;base=r.config;ed.keys=r.keys||ed.keys;draft=clone(base);showing=fromFile=false;draw();copies();say('Saved.')
    })
  }
  var NAMES={profile:'Home settings',dashboard:'the dashboard',dock:'the dock',hidden:'hidden apps',sort:'the order',clock:'the clock',topbar:'the top buttons',tiles:'names and icons',hdmi:'the HDMI card',idle:'the quiet screen',night:'the night',
    weather:'the weather',place:'the city',pinnedInputs:'inputs among the apps',theme:'the design',pictures:'your pictures',liveTv:'Live TV',buttons:'the remote buttons',presses:'what the remote buttons do',pointer:'the pointer',easier:'what is easier to see'};
  function clash(r,prefer){
    var box=el('clash'),p=document.createElement('p'),row=document.createElement('div');box.textContent='';box.hidden=false;row.className='row';
    p.textContent='Changed on the TV meanwhile: '+r.conflicts.map(function(k){return NAMES[k]||k}).join(', ')+'. Your other changes are kept either way.';
    [['Keep mine','mine'],['Keep the TV’s','theirs']].forEach(function(o){
      var b=document.createElement('button');b.textContent=o[0];
      b.onclick=function(){r.conflicts.forEach(function(k){prefer[k]=o[1]});save(prefer)};row.appendChild(b)
    });
    box.appendChild(p);box.appendChild(row);say('Not saved yet.');box.scrollIntoView({block:'center'})
  }
  var ERRORS={bar:'The top bar has room for 12 buttons. Remove one first.',action:'The TV does not know one of these steps.',actions:'There is room for 20 actions.',house:'There is room for eight things.','house-kind':'This kind of thing cannot be on the panel.','house-away':'Home Assistant does not answer, so nothing was added.',calendar:'That is not the address of a calendar. It starts with https:// or webcal://.','guest-name':'A network name has 1 to 32 characters.','guest-password':'A Wi-Fi password has 8 to 63 plain characters.',space:'There is no room left on the TV.',unreadable:'The TV cannot read this now. Nothing was changed. Try again.',busy:'Another device is saving. Try again.',large:'This file is too large for Calm settings.',damaged:'This file is damaged. Nothing was changed.',
    newer:'This file was made by a newer version of Calm. Update the TV first.',other:'This is not a file with Calm settings.',gone:'This copy is no longer on the TV.',
    invalid:'Check the design, Live TV and remote buttons, then try again.',
    reverted:'Could not save. Your earlier settings are back.',
    copy:'The TV could not keep a copy of the present settings, so nothing was changed.'};
  function named(keys){return keys.map(function(k){return NAMES[k]||k}).join(', ')}
  // the copies the TV made by itself before a change
  function copies(){
    edit({op:'copies'},function(r){
      var box=el('ecopies');box.textContent='';
      r.copies.forEach(function(c){
        var row=document.createElement('div'),s=document.createElement('span'),b=document.createElement('button'),when=c.at?new Date(c.at).toLocaleString([],{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'an unknown time';
        row.className='item';s.textContent='On the TV: '+when;b.textContent='Go back';b.style.width='auto';b.style.padding='0 16px';b.setAttribute('aria-label','Go back to '+when);
        b.onclick=function(){
          say('Going back…');
          edit({op:'back',id:c.id},function(){edit({op:'get'},function(g){fromFile=showing=false;ed=g;base=g.config;base.dock=base.dock||[];draft=clone(base);el('clash').hidden=true;draw();copies();
            say('The settings from '+when+' are back. What was there is now a copy as well.')})})
        };
        row.appendChild(s);row.appendChild(b);box.appendChild(row)
      })
    })
  }
  el('eexport').onclick=function(){
    edit({op:'export'},function(r){
      var a=document.createElement('a'),url=URL.createObjectURL(new Blob([r.file],{type:'application/json'}));
      a.href=url;a.download=r.name;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url)},60000);
      say('Saved as '+r.name+'. Not in it: '+r.leftOut.join(', ')+'.')
    })
  };
  el('eimport').onclick=function(){el('efile').click()};
  // The file only fills this page. It is looked over, shown on the TV and saved like any other change
  el('efile').onchange=function(){
    var f=this.files[0],reader=new FileReader();this.value='';if(!f)return;
    if(f.size>65536)return say(ERRORS.large);
    reader.onerror=function(){say('This file could not be read.')};
    reader.onload=function(){
      edit({op:'check',file:reader.result},function(r){
        if(!r.changes.length)return say('This file has the settings the TV already has.');
        draft=r.config;draft.dock=draft.dock||[];fromFile=true;el('clash').hidden=true;draw();
        say('From the file'+(r.made?' of '+r.made:'')+': '+named(r.changes)+'. Not saved yet.'+(r.skipped.length?' Not everything could be read in: '+named(r.skipped)+'.':'')+
          (r.missing.length?' Not on this TV: '+r.missing.join(', ')+'.':''))
      })
    };
    reader.readAsText(f)
  };
  el('open').onclick=openEditor;el('eback').onclick=closeEditor;
  el('eadd').onchange=function(){if(this.value){draft.dock.push(this.value);draw()}};
  el('ebaradd').onchange=function(){
    var v=this.value,b;if(!v)return;
    if(v.charAt(0)==='p')b=clone(ed.presets[+v.slice(1)]);else if(v.charAt(0)==='n')b={label:actName(v.slice(1)).slice(0,40),icon:'check',action:'act.'+v.slice(1)};else b={label:appName(v.slice(1)),icon:'grid',app:v.slice(1)};
    draft.topbar=(draft.topbar||ed.shown).concat([b]);draw()
  };
  el('eapp').onchange=function(){el('ename').blur();draw()};
  // The names change in place: drawing the lists again would swallow the tap that leaves the field.
  el('ename').oninput=function(){
    tileEdit('label',this.value.trim());
    draft.dock.forEach(function(id,i){el('edock').children[i].firstChild.textContent=appName(id)});
    [].forEach.call(el('eapp').options,function(o){o.textContent=appName(o.value)});touched()
  };
  el('eicon').onchange=function(){tileEdit('icon',this.value);draw()};
  el('ehide').onchange=function(){var id=el('eapp').value,h=(draft.hidden||[]).filter(function(x){return x!==id});if(this.value)h.push(id);draft.hidden=h;draw()};
  el('ehdmi').onchange=function(){draft.hdmi=this.value;draw()};
  el('eshow').onclick=function(){showing=!showing;if(showing)preview();else edit({op:'cancel'},function(){say('')});touched()};
  el('ecancel').onclick=function(){draft=clone(base);if(showing)edit({op:'cancel'},function(){});showing=fromFile=false;el('clash').hidden=true;say('');draw()};
  el('save').onclick=function(){save()};
`;
module.exports = { CSS, HTML, JS };
