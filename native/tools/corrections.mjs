// What the native Home says instead of Classic's own words. app/ stays as it is, so its mistakes are corrected here, in one plain list:
// tools/words.mjs takes it for art/words.json, tests/steps.mjs and tools/render-calm.mjs lay it over Classic's page before they compare.
// German is written with ß. Switzerland and Liechtenstein get ss (src/words.rs, and `corrected` below).
export const WORDS = {
  // One name for Home in each language: Accueil, Home, Home, Inicio
  'The first time, LG still does its own thing: then come back to Home.': {
    de: 'Beim ersten Mal macht die Taste noch, was LG vorsieht. Geh danach zurück zu Home.',
    es: 'La primera vez, LG hace aún lo suyo: luego vuelve a Inicio.',
  },
  'If an app opens, come back to Home': {
    de: 'Öffnet sich eine App, zurück zu Home',
    es: 'Si se abre una app, vuelve a Inicio',
  },
  // %s: where the name goes. Without it the name comes last
  'Could not open': { de: '%s konnte nicht geöffnet werden', nl: 'Kan %s niet openen' },
  'Uninstalling...': {
    fr: 'Désinstallation de %s...',
    de: '%s wird deinstalliert...',
    nl: '%s wordt verwijderd...',
    es: 'Desinstalando %s...',
  },
  'Could not uninstall': { de: '%s konnte nicht deinstalliert werden', nl: 'Kan %s niet verwijderen' },
  'Could not close': { nl: 'Sluiten mislukt' },
  'Reset customisation': { nl: 'Aanpassingen wissen' },
  'Off': { fr: 'Désactivé', es: 'Desactivado' },
  'Partly cloudy': { fr: 'Partiellement nuageux' },
  // une touche on the remote, un bouton on the screen
  'Remote buttons': { fr: 'Touches de la télécommande' },
  'Teach a button...': { fr: 'Attribuer une touche...', es: 'Asignar un botón...' },
  'Which app should it open?': { fr: 'Quelle app doit-elle ouvrir\u00a0?' },
  'Button': { fr: 'Touche' },
  'Give it back to LG': { fr: 'La rendre à LG' },
  'The button does what LG intended again': { fr: 'La touche refait ce que LG prévoyait' },
  'Could not save the button': { fr: 'Impossible d’enregistrer la touche' },
  'Could not read the remote buttons': { fr: 'Impossible de lire les touches' },
  'Press the button': { fr: 'Appuyez sur la touche' },
  'It will open': { fr: 'Elle ouvrira' },
  'The button now opens': { fr: 'La touche ouvre maintenant' },
  'This button is kept for its own use: choose another one': { fr: 'Cette touche garde son rôle\u00a0: choisissez-en une autre' },
  'No button was pressed': { fr: 'Aucune touche n’a été pressée' },
  'Twelve buttons are already taught': { fr: 'Douze touches sont déjà attribuées', es: 'Ya hay doce botones asignados' },
  'Give a button of the remote to an app or an input. It works everywhere, not only here.': {
    fr: 'Attribuez une touche de la télécommande à une app ou à une entrée. Elle fonctionne partout, pas seulement ici.',
  },
  'The app buttons (Netflix, Prime Video...) are the obvious ones to give': {
    fr: 'Les touches des apps (Netflix, Prime Video…) sont tout indiquées',
  },
  'Picture, sound, sleep timer': { fr: 'Image, son, arrêt programmé' },
  // app, not application, as everywhere else
  'Apps and inputs': { fr: 'Apps et entrées', es: 'Apps y entradas' },
  'Switch is unavailable': { fr: 'Changement d’app indisponible', es: 'Cambio de app no disponible' },
  // la VPN, móvil and dispositivo, as everywhere else
  'VPN off': { es: 'VPN desactivada' },
  'VPN not connected': { es: 'VPN no conectada' },
  'Block the internet if the VPN drops': { es: 'Bloquear internet si la VPN cae' },
  'Hold OK on an app to pause the VPN while it is open': {
    de: 'Halte OK auf einer App gedrückt, um das VPN zu pausieren, solange sie offen ist',
    es: 'Mantén OK en una app para pausar la VPN con la app abierta',
  },
  'Pause the VPN while open': { es: 'Pausar la VPN con la app abierta' },
  'Could not read the VPN': { nl: 'Kan de VPN niet lezen', es: 'No se pudo leer la VPN' },
  'Could not change the VPN': { nl: 'Kan de VPN niet wijzigen', es: 'No se pudo cambiar la VPN' },
  'open this on your phone or computer': { es: 'abre esto en tu móvil u ordenador' },
  'Automatic (the device that is on)': { es: 'Automático (el dispositivo encendido)' },
  "The device's own name": { es: 'El nombre del dispositivo' },
  'Switching to LG Home... Come back with the Calm TV app or a restart.': {
    es: 'Cambiando a LG Home… Vuelve con la app Calm TV o reiniciando.',
  },
};

/** Names that Classic writes the same in every language. The native Home knows them by the English one. */
export const NAMES = {
  'Home': { en: 'Home', fr: 'Accueil', de: 'Home', nl: 'Home', es: 'Inicio' },
  'Live TV': { en: 'Live TV', fr: 'Live TV', de: 'Live TV', nl: 'Live TV', es: 'Live TV' },
  'Films': { en: 'Films', fr: 'Films', de: 'Filme', nl: 'Films', es: 'Películas' },
  'Music': { en: 'Music', fr: 'Musique', de: 'Musik', nl: 'Muziek', es: 'Música' },
  'Sport': { en: 'Sport', fr: 'Sport', de: 'Sport', nl: 'Sport', es: 'Deportes' },
  'Madrid': { en: 'Madrid', fr: 'Madrid', de: 'Madrid', nl: 'Madrid', es: 'Madrid' },
  'Bruxelles': { en: 'Brussels', fr: 'Bruxelles', de: 'Brüssel', nl: 'Brussel', es: 'Bruselas' },
  'Amsterdam': { en: 'Amsterdam', fr: 'Amsterdam', de: 'Amsterdam', nl: 'Amsterdam', es: 'Ámsterdam' },
  'Berlin': { en: 'Berlin', fr: 'Berlin', de: 'Berlin', nl: 'Berlijn', es: 'Berlín' },
  'Rome': { en: 'Rome', fr: 'Rome', de: 'Rom', nl: 'Rome', es: 'Roma' },
  'Vienne': { en: 'Vienna', fr: 'Vienne', de: 'Wien', nl: 'Wenen', es: 'Viena' },
  'Prague': { en: 'Prague', fr: 'Prague', de: 'Prag', nl: 'Praag', es: 'Praga' },
  'Copenhague': { en: 'Copenhagen', fr: 'Copenhague', de: 'Kopenhagen', nl: 'Kopenhagen', es: 'Copenhague' },
  'Paris': { en: 'Paris', fr: 'Paris', de: 'Paris', nl: 'Parijs', es: 'París' },
  'Lisbonne': { en: 'Lisbon', fr: 'Lisbonne', de: 'Lissabon', nl: 'Lissabon', es: 'Lisboa' },
};

/** English is written the British way. This is what American spelling changes. */
export const AMERICAN = {
  'Customise': 'Customize',
  'Reset customisation': 'Reset customization',
  'Reset customisation?': 'Reset customization?',
  'Favourite channels': 'Favorite channels',
  'No favourites yet': 'No favorites yet',
  'No programme information': 'No program information',
};

/** Lays all this over Classic's page: `page` is its window. Runs inside the page too, so it uses nothing from here. */
function lay(page, words, names, swiss) {
  var said = (page.TX[page.LANG] = Object.assign({}, page.TXL[page.LANG], page.TX[page.LANG], words));
  if (swiss) for (var key in said) said[key] = said[key].replace(/ß/g, 'ss');
  for (var g in page.GLYPHS) page.GLYPHS[g].name = names[page.GLYPHS[g].name] || page.GLYPHS[g].name;
  page.CITIES.forEach(function (c) {
    c[1] = names[c[1]] || c[1];
  });
  var open = page.openMenu,
    toast = page.toast;
  page.openMenu = function (title, items) {
    items.forEach(function (i) {
      if (i.label === 'Home') i.label = names.Home;
    });
    open(title === 'Home' ? names.Home : title, items);
  };
  // Classic writes the name last. It goes to its place, where the language has one.
  page.toast = function (text) {
    for (var key in said) {
      var start = said[key] + ' ';
      if (/%s/.test(start) && text.indexOf(start) === 0) text = said[key].replace('%s', text.slice(start.length));
    }
    toast.apply(page, [text].concat([].slice.call(arguments, 1)));
  };
}
/** The code that does it for a locale, to run in Classic's page after its own. */
export function overlay(locale) {
  const [lang, region] = locale.split('-');
  const of = table => Object.fromEntries(Object.entries(table).flatMap(([key, to]) => (to[lang] ? [[key, to[lang]]] : [])));
  const words = { ...of(WORDS), ...(locale === 'en-US' && AMERICAN) };
  const swiss = lang === 'de' && (region === 'CH' || region === 'LI');
  return '(' + lay + ')(window, ' + [words, of(NAMES), swiss].map(x => JSON.stringify(x)).join(', ') + ');';
}
