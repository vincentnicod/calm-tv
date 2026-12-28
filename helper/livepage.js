// What a phone shows while Live TV is set up (helper/livepair.js serves it on port 8766, for ten minutes, with the code of the TV): the login of the
// provider, then its categories with a switch each. One self-contained page, in the phone's language; nothing is loaded from elsewhere.
//   html(acceptLanguage)            -> the page
//   suggest(cats, acceptLanguage)   -> the ids of the categories that start switched on
const LANGS = ['en', 'fr', 'de', 'nl', 'es'];
const T = {
  'title': ['Live TV', 'Live TV', 'Live TV', 'Live TV', 'Live TV'],
  'code': [
    'Code shown on the TV',
    'Code affiché sur le téléviseur',
    'Code auf dem Fernseher',
    'Code op de tv',
    'Código que muestra el televisor',
  ],
  'connect': ['Your provider', 'Votre fournisseur', 'Dein Anbieter', 'Je aanbieder', 'Tu proveedor'],
  'lead': [
    'Enter what your provider gave you. It stays on this TV.',
    'Saisissez ce que votre fournisseur vous a donné. Tout reste sur ce téléviseur.',
    'Gib ein, was du von deinem Anbieter bekommen hast. Es bleibt auf diesem Fernseher.',
    'Vul in wat je van je aanbieder kreeg. Het blijft op deze tv.',
    'Introduce lo que te dio tu proveedor. Se queda en este televisor.',
  ],
  'tabLogin': ['Login', 'Identifiants', 'Zugangsdaten', 'Inloggegevens', 'Datos de acceso'],
  'tabLink': ['Link', 'Lien', 'Link', 'Link', 'Enlace'],
  'server': ['Server', 'Serveur', 'Server', 'Server', 'Servidor'],
  'user': ['User name', 'Nom d’utilisateur', 'Benutzername', 'Gebruikersnaam', 'Usuario'],
  'pass': ['Password', 'Mot de passe', 'Passwort', 'Wachtwoord', 'Contraseña'],
  'keep': ['unchanged', 'inchangé', 'unverändert', 'ongewijzigd', 'sin cambios'],
  'link': [
    'The whole link, or an M3U playlist',
    'Le lien entier, ou une liste M3U',
    'Der ganze Link oder eine M3U-Liste',
    'De hele link, of een M3U-lijst',
    'El enlace completo, o una lista M3U',
  ],
  'epg': [
    'Guide address (optional)',
    'Adresse du guide (facultatif)',
    'Adresse des Programms (optional)',
    'Adres van de gids (optioneel)',
    'Dirección de la guía (opcional)',
  ],
  'go': ['Connect', 'Se connecter', 'Verbinden', 'Verbinden', 'Conectar'],
  'wait': ['Connecting…', 'Connexion…', 'Verbinden…', 'Verbinden…', 'Conectando…'],
  'cats': [
    'What do you want on the TV?',
    'Quelles chaînes voulez-vous ?',
    'Was soll auf den Fernseher?',
    'Wat wil je op de tv?',
    '¿Qué quieres en el televisor?',
  ],
  'catsLead': [
    'Only these categories are loaded. You can change them later.',
    'Seules ces catégories sont chargées. Vous pourrez les changer plus tard.',
    'Nur diese Kategorien werden geladen. Du kannst sie später ändern.',
    'Alleen deze categorieën worden geladen. Je kunt ze later wijzigen.',
    'Solo se cargan estas categorías. Podrás cambiarlas más tarde.',
  ],
  'find': ['Find a category', 'Chercher une catégorie', 'Kategorie suchen', 'Categorie zoeken', 'Buscar una categoría'],
  'only': ['Show the chosen ones', 'Voir les choisies', 'Nur gewählte zeigen', 'Toon de gekozen', 'Ver las elegidas'],
  'none': ['Clear', 'Tout désactiver', 'Alle aus', 'Alles uit', 'Quitar todo'],
  'save': ['Send to the TV', 'Envoyer au téléviseur', 'An den Fernseher senden', 'Naar de tv sturen', 'Enviar al televisor'],
  'chosen': ['chosen', 'choisies', 'gewählt', 'gekozen', 'elegidas'],
  'until': [
    'Connected. Subscription until',
    'Connecté. Abonnement jusqu’au',
    'Verbunden. Abo bis',
    'Verbonden. Abonnement tot',
    'Conectado. Suscripción hasta el',
  ],
  'connected': ['Connected.', 'Connecté.', 'Verbunden.', 'Verbonden.', 'Conectado.'],
  'screens': ['screens at once', 'écrans à la fois', 'Bildschirme gleichzeitig', 'schermen tegelijk', 'pantallas a la vez'],
  'screen': [
    'one screen at a time',
    'un seul écran à la fois',
    'nur ein Bildschirm gleichzeitig',
    'één scherm tegelijk',
    'una sola pantalla a la vez',
  ],
  'other': ['Change the login', 'Changer d’identifiants', 'Zugangsdaten ändern', 'Inloggegevens wijzigen', 'Cambiar los datos'],
  'done': ['Done', 'C’est prêt', 'Fertig', 'Klaar', 'Listo'],
  'doneLead': [
    'The TV is loading your channels. You can close this page.',
    'Le téléviseur charge vos chaînes. Vous pouvez fermer cette page.',
    'Der Fernseher lädt deine Sender. Du kannst diese Seite schließen.',
    'De tv laadt je zenders. Je kunt deze pagina sluiten.',
    'El televisor está cargando tus canales. Puedes cerrar esta página.',
  ],
  'lost': [
    'The TV does not answer. Open the code on the TV again.',
    'Le téléviseur ne répond pas. Affichez de nouveau le code sur le téléviseur.',
    'Der Fernseher antwortet nicht. Rufe den Code am Fernseher erneut auf.',
    'De tv antwoordt niet. Open de code op de tv opnieuw.',
    'El televisor no responde. Vuelve a mostrar el código en el televisor.',
  ],
  'old': [
    'This code is no longer valid. Type the one the TV shows now.',
    'Ce code n’est plus valable. Saisissez celui que le téléviseur affiche maintenant.',
    'Dieser Code gilt nicht mehr. Gib den ein, den der Fernseher jetzt zeigt.',
    'Deze code is niet meer geldig. Typ de code die de tv nu toont.',
    'Este código ya no es válido. Escribe el que muestra ahora el televisor.',
  ],
  'renew': ['Enter the new code', 'Saisir le nouveau code', 'Neuen Code eingeben', 'Nieuwe code invoeren', 'Introducir el código nuevo'],
  'see': ['Show', 'Afficher', 'Zeigen', 'Toon', 'Mostrar'],
  'hide': ['Hide', 'Masquer', 'Verbergen', 'Verberg', 'Ocultar'],
  'all': ['Show all', 'Tout voir', 'Alle zeigen', 'Toon alles', 'Ver todas'],
  'nothing': [
    'No category to show.',
    'Aucune catégorie à afficher.',
    'Keine Kategorie gefunden.',
    'Geen categorie gevonden.',
    'Ninguna categoría que mostrar.',
  ],
  // the service's own sentences (xtream.js SAY, live.js)
  'Wrong code.': ['Wrong code.', 'Code incorrect.', 'Falscher Code.', 'Onjuiste code.', 'Código incorrecto.'],
  'Too many wrong codes. Show a new code on the TV.': [
    '',
    'Trop de codes incorrects. Affichez un nouveau code sur le téléviseur.',
    'Zu viele falsche Codes. Zeige am Fernseher einen neuen Code an.',
    'Te veel onjuiste codes. Toon een nieuwe code op de tv.',
    'Demasiados códigos incorrectos. Muestra un código nuevo en el televisor.',
  ],
  'The provider’s address does not answer.': [
    '',
    'L’adresse du fournisseur ne répond pas.',
    'Die Adresse des Anbieters antwortet nicht.',
    'Het adres van de aanbieder antwoordt niet.',
    'La dirección del proveedor no responde.',
  ],
  'That address answers, but not as an IPTV provider.': [
    '',
    'Cette adresse répond, mais ce n’est pas un fournisseur IPTV.',
    'Diese Adresse antwortet, ist aber kein IPTV-Anbieter.',
    'Dat adres antwoordt, maar is geen IPTV-aanbieder.',
    'Esa dirección responde, pero no es un proveedor de IPTV.',
  ],
  'The provider refused this user name and password.': [
    '',
    'Le fournisseur refuse ce nom d’utilisateur ou ce mot de passe.',
    'Der Anbieter lehnt Benutzername und Passwort ab.',
    'De aanbieder weigert deze gebruikersnaam of dit wachtwoord.',
    'El proveedor rechaza este usuario o esta contraseña.',
  ],
  'The subscription has ended.': [
    '',
    'L’abonnement est terminé.',
    'Das Abo ist abgelaufen.',
    'Het abonnement is afgelopen.',
    'La suscripción ha terminado.',
  ],
  'The provider has blocked this account.': [
    '',
    'Le fournisseur a bloqué ce compte.',
    'Der Anbieter hat dieses Konto gesperrt.',
    'De aanbieder heeft dit account geblokkeerd.',
    'El proveedor ha bloqueado esta cuenta.',
  ],
  'Fill in the server, the user name and the password.': [
    '',
    'Remplissez le serveur, le nom d’utilisateur et le mot de passe.',
    'Fülle Server, Benutzername und Passwort aus.',
    'Vul de server, de gebruikersnaam en het wachtwoord in.',
    'Rellena el servidor, el usuario y la contraseña.',
  ],
  'The address must start with http:// or https://': [
    '',
    'L’adresse doit commencer par http:// ou https://',
    'Die Adresse muss mit http:// oder https:// beginnen',
    'Het adres moet met http:// of https:// beginnen',
    'La dirección debe empezar por http:// o https://',
  ],
  'No channels were found at that address.': [
    '',
    'Aucune chaîne trouvée à cette adresse.',
    'Unter dieser Adresse wurden keine Sender gefunden.',
    'Op dat adres zijn geen zenders gevonden.',
    'No se encontraron canales en esa dirección.',
  ],
  'Choose at least one category.': [
    '',
    'Choisissez au moins une catégorie.',
    'Wähle mindestens eine Kategorie.',
    'Kies ten minste één categorie.',
    'Elige al menos una categoría.',
  ],
};
const langs = h =>
  String(h || '')
    .split(',')
    .map(x => x.split(';')[0].trim())
    .filter(x => /^[a-z]{2,3}(-|$)/i.test(x));
const words = l => {
  const i = LANGS.indexOf(l),
    o = {};
  for (const k of Object.keys(T)) o[k] = T[k][i] || k;
  return o;
};

// ---- the categories that start switched on: those of the phone's language and country, by the names providers give them; all of them when
// there are only a few. Never one for adults. ----
const PLACES = {
  FR: ['FR', 'FRANCE', 'FRENCH', 'FRANCAIS', 'FRANCAISE'],
  CH: ['CH', 'SUISSE', 'SWISS', 'SCHWEIZ', 'SWITZERLAND', 'SVIZZERA'],
  BE: ['BE', 'BELGIQUE', 'BELGIUM', 'BELGIE'],
  DE: ['DE', 'GERMANY', 'DEUTSCHLAND', 'DEUTSCH', 'GERMAN', 'ALLEMAGNE'],
  AT: ['AT', 'AUSTRIA', 'OSTERREICH'],
  NL: ['NL', 'NETHERLANDS', 'NEDERLAND', 'DUTCH', 'HOLLAND'],
  ES: ['ES', 'SPAIN', 'ESPANA', 'SPANISH', 'ESPAGNE'],
  GB: ['UK', 'GB', 'ENGLISH', 'BRITAIN'],
  US: ['US', 'USA', 'AMERICA'],
};
const HOME = { fr: 'FR', de: 'DE', nl: 'NL', es: 'ES', en: 'GB' };
const ADULT = /\b(?:adults?|adultes?|xxx|porn\w*|erot\w*|18\s*\+)|\+\s*18\b/i;
function suggest(cats, accept) {
  const ok = cats.filter(c => !ADULT.test(c.name));
  if (cats.length <= 12) return ok.map(c => c.id);
  const first = (langs(accept)[0] || 'en').split('-'),
    want = {};
  for (const p of [HOME[first[0].toLowerCase()], String(first[1] || '').toUpperCase()]) for (const w of PLACES[p] || []) want[w] = true;
  return ok
    .filter(c =>
      c.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .split(/[^A-Z]+/)
        .some(w => want[w])
    )
    .map(c => c.id);
}

const CSS = `*{box-sizing:border-box;margin:0}html{-webkit-text-size-adjust:100%;background:#0b0c10}body{font:17px/1.45 -apple-system,system-ui,Roboto,sans-serif;background:#0b0c10;color:#f5f6f8;max-width:560px;margin:0 auto;padding:28px 20px 60px;padding:calc(34px + env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) calc(120px + env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));-webkit-tap-highlight-color:transparent}
h1{font-size:32px;line-height:1.15;letter-spacing:-.02em;font-weight:650;outline:0;overflow-wrap:break-word}p{color:rgba(245,246,248,.76);margin:10px 0 22px}label{display:block;font-size:15px;color:rgba(245,246,248,.76);margin:16px 0 6px}
input{font:inherit;width:100%;height:54px;padding:0 18px;border-radius:16px;border:1px solid rgba(255,255,255,.14);background:#16181f;color:#f5f6f8}input::placeholder{color:rgba(245,246,248,.55)}input:focus{outline:2px solid #f2b880;border-color:transparent}input[aria-invalid=true]{border-color:#ff9b8f}
button{font:inherit;font-weight:650;border:0;border-radius:27px;min-height:54px;padding:6px 24px;background:#f5f6f8;color:#0b0c10;width:100%;margin-top:26px;touch-action:manipulation}button:disabled,button[aria-disabled=true]{opacity:.5}button:focus-visible,.cat input:focus-visible{outline:2px solid #f2b880;outline-offset:3px}.cat input:focus:not(:focus-visible){outline:0}
.tabs{display:flex;background:#16181f;border-radius:18px;padding:4px;margin-bottom:6px}.tabs button{flex:1;margin:0;min-height:44px;padding:0 8px;border-radius:14px;background:none;color:rgba(245,246,248,.76)}.tabs button[aria-selected=true]{background:#f5f6f8;color:#0b0c10}
.err{background:#3b1a18;border-radius:16px;padding:14px 18px;margin:18px 0 0;color:#ffd9d4;scroll-margin:20px}.bar .err{max-width:520px;margin:0 auto 14px}.err button,.bar .err button{display:block;width:auto;min-height:44px;margin:4px 0 -8px;padding:0;background:none;color:#f2b880;text-align:left}.ok{color:#f2b880;margin:0 0 6px;font-weight:600}
#codebox{margin-bottom:26px}#code{font-size:26px;letter-spacing:.2em;text-align:center}.pw{position:relative}.pw input{padding-right:116px}.pw button{position:absolute;right:5px;top:5px;width:auto;min-height:44px;margin:0;padding:0 14px;border-radius:12px;background:none;color:#f2b880;font-size:15px}
.find{position:sticky;top:0;z-index:1;background:#0b0c10;padding:calc(8px + env(safe-area-inset-top)) 2px 8px;margin:0 -2px}
.cat{display:flex;align-items:center;min-height:56px;padding:8px 4px;border-bottom:1px solid rgba(255,255,255,.08);color:#f5f6f8;font-size:17px;margin:0;touch-action:manipulation;content-visibility:auto;contain-intrinsic-size:auto 56px}.cat span{flex:1;min-width:0;overflow-wrap:anywhere}.cat em{font-style:normal;color:rgba(245,246,248,.58);margin:0 14px}
.cat input{appearance:none;-webkit-appearance:none;width:52px;height:32px;flex:none;padding:0;border:0;border-radius:16px;background:#343843;position:relative;transition:background .15s}.cat input:after{content:"";position:absolute;left:3px;top:3px;width:26px;height:26px;border-radius:13px;background:#fff;transition:transform .15s}.cat input:checked{background:#d8924c}.cat input:checked:after{transform:translateX(20px)}
.links{display:flex;justify-content:space-between;gap:20px;margin:6px 0}.links button,.plain{width:auto;min-height:44px;margin:0;padding:0;background:none;color:#f2b880;font-weight:600}.plain{margin-top:22px}
.bar{position:fixed;left:0;right:0;bottom:0;z-index:2;padding:14px 20px;padding:14px max(20px,env(safe-area-inset-right)) calc(14px + env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));background:#0b0c10;border-top:1px solid rgba(255,255,255,.1)}#save{max-width:520px;margin:0 auto;display:block}[hidden]{display:none!important}@media (prefers-reduced-motion:reduce){*{transition:none!important}}`;

// the page's script: sent as text, runs in the phone's browser. The login is only in its fields and in what is posted to the TV. A code lasts
// ten minutes: afterwards the TV shows another one, which can be typed or scanned here without losing what was filled in or chosen.
const SCRIPT = `(function(){
var $=function(i){return document.getElementById(i)},code='',tab='login',cats=[],rows=[],boxes=[],n=0,only=false,busy=false,kept=false,last='',from='',beat=0,MANY='Too many wrong codes. Show a new code on the TV.';
function t(k){return W[k]||k}
function focus(e){try{e.focus({preventScroll:true})}catch(_){e.focus()}}
function show(id,quiet){['s-login','s-cats','s-done'].forEach(function(x){$(x).hidden=x!==id});$('bar').hidden=id!=='s-cats';
if(id==='s-cats')$('bar').insertBefore($('err'),$('save'));else $('s-login').appendChild($('err'));
scrollTo(0,0);if(!quiet)focus($(id).querySelector('h1'))}
function err(m,field){['code','server','user','pass','link'].forEach(function(x){$(x).removeAttribute('aria-invalid')});
$('err').hidden=!m;$('errt').textContent=m?t(m):'';$('again').hidden=!m||$('s-cats').hidden||!needsCode(m);
if(!m)return;if(field){$(field).setAttribute('aria-invalid','true');focus($(field))}$('err').scrollIntoView({block:'nearest'})}
function needsCode(m){return m==='lost'||m==='old'||m==='Wrong code.'||m===MANY}
function askCode(){$('codebox').hidden=false}
function fail(m){if(needsCode(m))askCode();
err(m,$('s-login').hidden?'':needsCode(m)&&m!=='lost'?'code':m==='The provider refused this user name and password.'&&tab==='login'?'pass':'')}
function typedCode(){return $('code').value.replace(/\\D/g,'')}
function post(p,b,ms){var was=typedCode()||code,timer;b.code=was;
return Promise.race([fetch(p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}),
new Promise(function(_,no){timer=setTimeout(function(){no('lost')},ms)})]).then(function(r){return r.json().then(function(j){return{r:r,j:j}})})
.then(function(x){clearTimeout(timer);if(x.r.status===403){var scanned=was===code;code='';throw x.j.closed?MANY:scanned?'old':'Wrong code.'}
if(!x.r.ok)throw x.j.error||'lost';code=was;$('code').value='';$('codebox').hidden=true;return x.j},
function(){clearTimeout(timer);throw 'lost'})}
/* while somebody types or chooses, the TV is told now and then: the code then lasts longer (helper/livepair.js) */
function alive(){var now=Date.now();if(!code||busy||now-beat<45000)return;beat=now;fetch('/alive',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:code})}).catch(function(){})}
['input','change','click'].forEach(function(x){addEventListener(x,alive)});
function info(i){var s='';if(i){s=i.until?t('until')+' '+new Date(i.until*1000).toLocaleDateString(LANG,{day:'numeric',month:'long',year:'numeric'}):t('connected');
if(i.max)s+=' · '+(i.max===1?t('screen'):i.max+' '+t('screens'))}$('info').textContent=s}
function count(){$('save').textContent=t('save')+' · '+n+' '+t('chosen');$('save').disabled=!n}
function fold(s){s=String(s).toLowerCase();return s.normalize?s.normalize('NFD').replace(/[\\u0300-\\u036f]/g,''):s}
function build(){var b=$('cats'),all=document.createDocumentFragment();rows=[];boxes=[];n=0;b.textContent='';cats.forEach(function(c,k){
var l=document.createElement('label'),s=document.createElement('span'),i=document.createElement('input');c.key=fold(c.name);if(c.on)n++;
l.className='cat';s.textContent=c.name;i.type='checkbox';i.setAttribute('role','switch');i.checked=!!c.on;i.value=k;l.appendChild(s);
if(c.n){var e=document.createElement('em');e.textContent=c.n;l.appendChild(e)}l.appendChild(i);all.appendChild(l);rows.push(l);boxes.push(i)});b.appendChild(all);count()}
function list(){var f=fold($('find').value.trim()),seen=0;cats.forEach(function(c,k){var h=!!((f&&c.key.indexOf(f)<0)||(only&&!c.on));
if(!h)seen++;if(rows[k].hidden!==h)rows[k].hidden=h});$('nothing').textContent=seen?'':t('nothing')}
function setOnly(x){only=x;$('only').textContent=t(x?'all':'only')}
function choose(x){cats=x.cats;$('find').value='';setOnly(false);info(x.info);build();list();show('s-cats')}
function pick(k){tab=k;['login','link'].forEach(function(x){var b=$('t-'+x);b.setAttribute('aria-selected',x===k);b.tabIndex=x===k?0:-1;$('f-'+x).hidden=x!==k})}
function see(on){$('pass').type=on?'text':'password';$('see').textContent=t(on?'hide':'see');$('see').setAttribute('aria-pressed',on)}
$('t-login').onclick=function(){pick('login')};$('t-link').onclick=function(){pick('link')};
$('tabs').onkeydown=function(e){if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();pick(tab==='login'?'link':'login');focus($('t-'+tab))}};
$('see').onclick=function(){see($('pass').type==='password')};
$('server').oninput=$('user').oninput=function(){if(kept){kept=false;$('pass').placeholder=''}};
$('form').onsubmit=function(e){e.preventDefault();if(busy)return;err('');
if(!$('codebox').hidden&&!code&&typedCode().length!==6)return err('code','code');
var login=tab==='login',b=login?{server:$('server').value.trim(),user:$('user').value.trim(),pass:$('pass').value}:{link:$('link').value.trim(),epg:$('epg').value.trim()};
var gap=login?(!b.server?'server':!b.user?'user':!b.pass&&!kept?'pass':''):b.link?'':'link';
if(gap)return err(login?'Fill in the server, the user name and the password.':'The address must start with http:// or https://',gap);
var g=$('go'),id=JSON.stringify(login?[b.server,b.user]:[b.link]);busy=true;g.setAttribute('aria-disabled','true');g.textContent=t('wait');$('say').textContent=t('wait');see(false);
post('/connect',b,120000).then(function(x){
if(id===from&&last){x.cats.forEach(function(c){if(last.has(c.id))c.on=last.get(c.id)})}
from=id;last='';choose(x)}).catch(fail).then(function(){busy=false;g.removeAttribute('aria-disabled');g.textContent=t('go');$('say').textContent=''})};
function back(){last=new Map(cats.map(function(c){return[c.id,!!c.on]}));err('');show('s-login')}
$('cats').onchange=function(e){var c=cats[+e.target.value];if(!c||!!c.on===e.target.checked)return;c.on=e.target.checked;n+=c.on?1:-1;count()};
$('find').oninput=list;$('find').onkeydown=function(e){if(e.key==='Enter')this.blur()};$('only').onclick=function(){setOnly(!only);list()};
$('none').onclick=function(){cats.forEach(function(c,k){if(c.on){c.on=false;boxes[k].checked=false}});n=0;setOnly(false);count();list()};
$('other').onclick=back;$('again').onclick=function(){back();askCode();focus($('code'))};
$('save').onclick=function(){if(busy||!n)return;busy=true;err('');$('save').setAttribute('aria-disabled','true');
post('/bouquet',{on:cats.filter(function(c){return c.on}).map(function(c){return c.id})},30000)
.then(function(){['server','user','pass','link','epg'].forEach(function(x){$(x).value=''});last='';show('s-done')}).catch(fail).then(function(){busy=false;$('save').removeAttribute('aria-disabled')})};
function scan(){var m=location.hash.match(/\\d{6}/);if(!m)return false;code=m[0];$('code').value='';$('codebox').hidden=true;history.replaceState(null,'','/');
err('');if(!$('s-cats').hidden)back();
post('/start',{},20000).then(function(x){if(busy||from||$('server').value||$('link').value)return;
if(x.source&&x.source.server){$('server').value=x.source.server;$('user').value=x.source.user;$('pass').placeholder=t('keep');kept=true}
else if(x.source)pick('link');
if(x.bouquet)choose({cats:x.bouquet.cats,info:x.info})}).catch(fail);return true}
addEventListener('hashchange',scan);if(!scan())askCode();
})();`;

function html(accept) {
  const l = langs(accept)
      .map(x => x.slice(0, 2).toLowerCase())
      .find(x => LANGS.indexOf(x) >= 0),
    lang = l || 'en',
    w = words(lang);
  const field = (id, label, more) => `<label for=${id}>${w[label]}</label><input id=${id} ${more}>`;
  const typed = 'autocapitalize=none autocorrect=off spellcheck=false autocomplete=off enterkeyhint=go';
  return `<!doctype html><html lang=${lang}><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=color-scheme content=dark><meta name=theme-color content="#0b0c10"><meta name=referrer content=same-origin><meta name=format-detection content="telephone=no"><title>${w.title}</title><style>${CSS}</style>
<div id=s-login><h1 tabindex=-1>${w.connect}</h1><p>${w.lead}</p><form id=form method=post novalidate><div id=codebox hidden>${field('code', 'code', 'inputmode=numeric maxlength=7 autocomplete=off enterkeyhint=go')}</div>
<div class=tabs id=tabs role=tablist><button type=button role=tab id=t-login aria-controls=f-login aria-selected=true>${w.tabLogin}</button><button type=button role=tab id=t-link aria-controls=f-link aria-selected=false tabindex=-1>${w.tabLink}</button></div>
<div id=f-login role=tabpanel aria-labelledby=t-login>${field('server', 'server', 'inputmode=url placeholder="http://…:8080" ' + typed)}${field('user', 'user', typed)}<label for=pass>${w.pass}</label><div class=pw><input id=pass type=password ${typed}><button type=button id=see aria-controls=pass aria-pressed=false>${w.see}</button></div></div>
<div id=f-link role=tabpanel aria-labelledby=t-link hidden>${field('link', 'link', 'inputmode=url placeholder="http://…" ' + typed)}${field('epg', 'epg', 'inputmode=url ' + typed)}</div>
<button id=go>${w.go}</button></form><div class=err id=err role=alert hidden><span id=errt></span><button type=button id=again hidden>${w.renew}</button></div></div>
<div id=s-cats hidden><div class=ok id=info></div><h1 tabindex=-1>${w.cats}</h1><p>${w.catsLead}</p><div class=find><input id=find type=search placeholder="${w.find}" aria-label="${w.find}" autocapitalize=none autocorrect=off spellcheck=false autocomplete=off enterkeyhint=search></div>
<div class=links><button type=button id=only>${w.only}</button><button type=button id=none>${w.none}</button></div><div id=cats role=group aria-label="${w.cats}"></div><p id=nothing role=status></p><button type=button class=plain id=other>${w.other}</button></div>
<div id=s-done hidden><h1 tabindex=-1>${w.done}</h1><p>${w.doneLead}</p></div>
<div id=say role=status style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)"></div><div class=bar id=bar hidden><button type=button id=save></button></div>
<script>var LANG=${JSON.stringify(lang)},W=${JSON.stringify(w).replace(/</g, '\\u003c')};${SCRIPT}</script></html>`;
}

module.exports = { html, suggest, words, LANGS, T };
