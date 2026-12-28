// Writes art/words.json: Classic's own translations and each locale's date and clock forms. Run after changing texts in app/src/js.
// Offline: the dictionaries are read from the page's scripts, which are not executed beyond their tables.
import vm from 'node:vm';
import { readFileSync, writeFileSync } from 'node:fs';
import { AMERICAN, NAMES, WORDS } from './corrections.mjs';
const js = name => readFileSync(new URL('../../app/src/js/' + name + '.js', import.meta.url), 'utf8');
const context = vm.createContext({});
const clock = js('clock');
const start = clock.indexOf('var TX ') < 0 ? clock.indexOf('var TX=') : clock.indexOf('var TX ');
vm.runInContext(clock.slice(start, clock.indexOf('function t(')), context);
for (const name of ['calm', 'menus', 'find', 'vpn', 'live']) {
  // Every "add these texts" block is a self-contained function that ends by filling TXL.
  for (const block of js(name).match(/^\(function \(\) \{\n[\s\S]*?^\}\)\(\);/gm) || [])
    if (block.includes('TXL[l]')) vm.runInContext(block, context);
}
const find = js('find');
vm.runInContext('{ let ' + find.slice(find.indexOf('words = ['), find.indexOf('function fold(')) + ' }', context);
// Texts that only the native Home has.
const own = {
  'Could not confirm launch of': {
    fr: 'Ouverture non confirmée pour',
    de: 'Start nicht bestätigt für',
    nl: 'Start niet bevestigd voor',
    es: 'No se pudo confirmar la apertura de',
  },
  'Saving settings…': { fr: 'Enregistrement…', de: 'Speichern…', nl: 'Opslaan…', es: 'Guardando…' },
  'This style cannot be shown': {
    fr: 'Ce style ne peut pas être affiché',
    de: 'Dieser Stil kann nicht angezeigt werden',
    nl: 'Deze stijl kan niet worden getoond',
    es: 'Este estilo no se puede mostrar',
  },
  'Settings saved': { fr: 'Réglages enregistrés', de: 'Einstellungen gespeichert', nl: 'Instellingen opgeslagen', es: 'Ajustes guardados' },
  'Saved in Home only': {
    fr: 'Enregistré dans l’accueil uniquement',
    de: 'Nur in Home gespeichert',
    nl: 'Alleen in Home opgeslagen',
    es: 'Guardado solo en Inicio',
  },
  'Saved by service only': {
    fr: 'Enregistré par le service uniquement',
    de: 'Nur im Dienst gespeichert',
    nl: 'Alleen door de service opgeslagen',
    es: 'Guardado solo en el servicio',
  },
  'Waiting for your apps': {
    fr: 'En attente de vos apps',
    de: 'Warten auf deine Apps',
    nl: 'Wachten op je apps',
    es: 'Esperando tus apps',
  },
  'No apps found yet': {
    fr: 'Aucune app trouvée pour l’instant',
    de: 'Noch keine Apps gefunden',
    nl: 'Nog geen apps gevonden',
    es: 'Aún no se ha encontrado ninguna app',
  },
  'Home keeps trying by itself.': {
    fr: 'L’accueil réessaie automatiquement.',
    de: 'Home versucht es von selbst weiter.',
    nl: 'Home blijft het vanzelf proberen.',
    es: 'Inicio lo sigue intentando automáticamente.',
  },
  // After the name of the button, Customise
  'opens LG Home, Luma or Home Chooser.': {
    fr: 'ouvre LG Home, Luma ou Home Chooser.',
    de: 'öffnet LG Home, Luma oder Home Chooser.',
    nl: 'opent LG Home, Luma of Home Chooser.',
    es: 'abre LG Home, Luma o Home Chooser.',
  },
  'Preview from your phone. Any button ends it.': {
    fr: 'Aperçu depuis votre téléphone. N’importe quelle touche y met fin.',
    de: 'Vorschau vom Handy. Jede Taste beendet sie.',
    nl: 'Voorbeeld vanaf je telefoon. Elke knop sluit het.',
    es: 'Vista previa desde el móvil. Cualquier botón la cierra.',
  },
  'Guest Wi-Fi': { fr: 'Wi-Fi invités', de: 'Gäste-WLAN', nl: 'Gastwifi', es: 'Wi-Fi de invitados' },
  'Point a phone’s camera at the code to join.': {
    fr: 'Visez le code avec l’appareil photo d’un téléphone pour vous connecter.',
    de: 'Mit der Handykamera auf den Code zeigen, um sich zu verbinden.',
    nl: 'Richt de camera van een telefoon op de code om te verbinden.',
    es: 'Apunta con la cámara del móvil al código para conectarte.',
  },
  'Network': { fr: 'Réseau', de: 'Netzwerk', nl: 'Netwerk', es: 'Red' },
  'Password': { fr: 'Mot de passe', de: 'Passwort', nl: 'Wachtwoord', es: 'Contraseña' },
  'No password': { fr: 'Sans mot de passe', de: 'Ohne Passwort', nl: 'Geen wachtwoord', es: 'Sin contraseña' },
  'OK shows the password': {
    fr: 'OK affiche le mot de passe',
    de: 'OK zeigt das Passwort',
    nl: 'OK toont het wachtwoord',
    es: 'OK muestra la contraseña',
  },
  'OK hides the password': {
    fr: 'OK masque le mot de passe',
    de: 'OK verbirgt das Passwort',
    nl: 'OK verbergt het wachtwoord',
    es: 'OK oculta la contraseña',
  },
  'Could not read the guest Wi-Fi': {
    fr: 'Impossible de lire le Wi-Fi invités',
    de: 'Gäste-WLAN konnte nicht gelesen werden',
    nl: 'Kan de gastwifi niet lezen',
    es: 'No se pudo leer el Wi-Fi de invitados',
  },
  'Pressed twice': { fr: 'Deux appuis', de: 'Zweimal gedrückt', nl: 'Twee keer gedrukt', es: 'Dos pulsaciones' },
  'Held': { fr: 'Appui long', de: 'Lang gedrückt', nl: 'Lang ingedrukt', es: 'Pulsación larga' },
  'Nothing': { fr: 'Rien', de: 'Nichts', nl: 'Niets', es: 'Nada' },
  'Network': { fr: 'Réseau', de: 'Netzwerk', nl: 'Netwerk', es: 'Red' },
  'At home is not available': {
    fr: 'À la maison n’est pas disponible',
    de: 'Zuhause ist nicht verfügbar',
    nl: 'Thuis is niet beschikbaar',
    es: 'En casa no está disponible',
  },
  'At home': { fr: 'À la maison', de: 'Zuhause', nl: 'Thuis', es: 'En casa' },
  'Screen off, sound on': {
    fr: 'Écran éteint, son actif',
    de: 'Bildschirm aus, Ton an',
    nl: 'Scherm uit, geluid aan',
    es: 'Pantalla apagada, con sonido',
  },
  'Pointer on Home': { fr: 'Pointeur sur l’accueil', de: 'Zeiger auf Home', nl: 'Aanwijzer op Home', es: 'Puntero en Inicio' },
  'Pointer on Home on or off': {
    fr: 'Pointeur sur l’accueil : activé ou désactivé',
    de: 'Zeiger auf Home ein oder aus',
    nl: 'Aanwijzer op Home aan of uit',
    es: 'Puntero en Inicio: activado o desactivado',
  },
  'Undo the last change': {
    fr: 'Annuler le dernier changement',
    de: 'Letzte Änderung zurücknehmen',
    nl: 'Laatste wijziging ongedaan maken',
    es: 'Deshacer el último cambio',
  },
  'The last change is undone': {
    fr: 'Le dernier changement est annulé',
    de: 'Die letzte Änderung ist zurückgenommen',
    nl: 'De laatste wijziging is ongedaan',
    es: 'Se ha deshecho el último cambio',
  },
  'Own pictures': { fr: 'Vos images', de: 'Eigene Bilder', nl: 'Eigen foto’s', es: 'Imágenes propias' },
  'Changed in two places': {
    fr: 'Modifié à deux endroits',
    de: 'An zwei Orten geändert',
    nl: 'Op twee plaatsen gewijzigd',
    es: 'Cambiado en dos sitios',
  },
  'Keep the settings of this TV': {
    fr: 'Garder les réglages de ce téléviseur',
    de: 'Einstellungen dieses Fernsehers behalten',
    nl: 'De instellingen van deze tv houden',
    es: 'Mantener los ajustes de este televisor',
  },
  'Take the ones from the phone': {
    fr: 'Prendre ceux du téléphone',
    de: 'Die vom Handy übernehmen',
    nl: 'Die van de telefoon nemen',
    es: 'Usar los del móvil',
  },
  'Easier to see': { fr: 'Plus lisible', de: 'Besser lesbar', nl: 'Beter leesbaar', es: 'Más fácil de leer' },
  'Contrast': { fr: 'Contraste', de: 'Kontrast', nl: 'Contrast', es: 'Contraste' },
  'Selection': { fr: 'Sélection', de: 'Auswahl', nl: 'Selectie', es: 'Selección' },
  'Text': { fr: 'Texte', de: 'Text', nl: 'Tekst', es: 'Texto' },
  'Normal contrast': { fr: 'Contraste normal', de: 'Normaler Kontrast', nl: 'Normaal contrast', es: 'Contraste normal' },
  'Stronger contrast': { fr: 'Contraste renforcé', de: 'Stärkerer Kontrast', nl: 'Sterker contrast', es: 'Más contraste' },
  'Normal selection': { fr: 'Sélection normale', de: 'Normale Auswahl', nl: 'Normale selectie', es: 'Selección normal' },
  'Clearer selection': {
    fr: 'Sélection plus visible',
    de: 'Deutlichere Auswahl',
    nl: 'Duidelijkere selectie',
    es: 'Selección más visible',
  },
  'Normal text': { fr: 'Texte normal', de: 'Normaler Text', nl: 'Normale tekst', es: 'Texto normal' },
  'Larger text': { fr: 'Texte plus grand', de: 'Größerer Text', nl: 'Grotere tekst', es: 'Texto más grande' },
  'Set all back to normal': {
    fr: 'Tout remettre à la normale',
    de: 'Alles auf normal zurücksetzen',
    nl: 'Alles weer op normaal zetten',
    es: 'Restablecer todo',
  },
  'Names and icons': { fr: 'Noms et icônes', de: 'Namen und Symbole', nl: 'Namen en pictogrammen', es: 'Nombres e iconos' },
  'Earlier settings': { fr: 'Réglages précédents', de: 'Frühere Einstellungen', nl: 'Eerdere instellingen', es: 'Ajustes anteriores' },
  'Go back to these settings?': {
    fr: 'Revenir à ces réglages\u00a0?',
    de: 'Zu diesen Einstellungen zurück?',
    nl: 'Terug naar deze instellingen?',
    es: '¿Volver a estos ajustes?',
  },
  'Reset customisation?': {
    fr: 'Tout réinitialiser\u00a0?',
    de: 'Anpassungen zurücksetzen?',
    nl: 'Aanpassingen wissen?',
    es: '¿Restablecer la personalización?',
  },
  'Yes, reset': { fr: 'Oui, réinitialiser', de: 'Ja, zurücksetzen', nl: 'Ja, wissen', es: 'Sí, restablecer' },
  'Dock, hidden apps, names, order and top buttons are reset': {
    fr: 'Dock, apps masquées, noms, ordre et boutons du haut sont réinitialisés',
    de: 'Dock, ausgeblendete Apps, Namen, Reihenfolge und obere Schaltflächen werden zurückgesetzt',
    nl: 'Dock, verborgen apps, namen, volgorde en knoppen bovenaan worden gewist',
    es: 'Se restablecen el dock, las apps ocultas, los nombres, el orden y los botones superiores',
  },
  'So are the chosen input, clock, idle screen, night mode, weather and city': {
    fr: 'Ainsi que l’entrée choisie, l’horloge, l’écran de repos, le mode nuit, la météo et la ville',
    de: 'Ebenso gewählter Eingang, Uhr, Ruhebildschirm, Nachtmodus, Wetter und Stadt',
    nl: 'Net als de gekozen ingang, klok, rustscherm, nachtmodus, weer en stad',
    es: 'También la entrada elegida, el reloj, la pantalla de reposo, el modo noche, el tiempo y la ciudad',
  },
  'The style and the remote buttons stay': {
    fr: 'Le style et les touches de la télécommande restent',
    de: 'Stil und Fernbedienungstasten bleiben',
    nl: 'De stijl en de knoppen van de afstandsbediening blijven',
    es: 'El estilo y los botones del mando se mantienen',
  },
  'Yes, go back': { fr: 'Oui, revenir', de: 'Ja, zurück', nl: 'Ja, terug', es: 'Sí, volver' },
  'Your current settings are kept as a copy': {
    fr: 'Les réglages actuels restent en sauvegarde',
    de: 'Die jetzigen Einstellungen bleiben als Sicherung',
    nl: 'De huidige instellingen blijven als back-up',
    es: 'Los ajustes actuales quedan como copia',
  },
  'Earlier settings are back': {
    fr: 'Les réglages précédents sont de retour',
    de: 'Frühere Einstellungen sind zurück',
    nl: 'Eerdere instellingen zijn terug',
    es: 'Han vuelto los ajustes anteriores',
  },
  'Could not read the earlier settings': {
    fr: 'Impossible de lire les réglages précédents',
    de: 'Frühere Einstellungen konnten nicht gelesen werden',
    nl: 'Kan de eerdere instellingen niet lezen',
    es: 'No se pudieron leer los ajustes anteriores',
  },
  'Status and copies': { fr: 'État et sauvegardes', de: 'Status und Sicherungen', nl: 'Status en back-ups', es: 'Estado y copias' },
  'Service': { fr: 'Service', de: 'Dienst', nl: 'Service', es: 'Servicio' },
  'Answering': { fr: 'Répond', de: 'Antwortet', nl: 'Antwoordt', es: 'Responde' },
  'running for %s': { fr: 'en marche depuis %s', de: 'läuft seit %s', nl: 'draait al %s', es: 'en marcha desde hace %s' },
  'Not answering': { fr: 'Ne répond pas', de: 'Antwortet nicht', nl: 'Antwoordt niet', es: 'No responde' },
  'last answer %s': { fr: 'dernière réponse %s', de: 'letzte Antwort %s', nl: 'laatste antwoord %s', es: 'última respuesta %s' },
  'No answer since Home started': {
    fr: 'Aucune réponse depuis le démarrage de l’accueil',
    de: 'Keine Antwort, seit Home läuft',
    nl: 'Geen antwoord sinds Home is gestart',
    es: 'Sin respuesta desde que arrancó Inicio',
  },
  'Your changes': { fr: 'Vos modifications', de: 'Deine Änderungen', nl: 'Je wijzigingen', es: 'Tus cambios' },
  'All saved': { fr: 'Tout est enregistré', de: 'Alles gespeichert', nl: 'Alles opgeslagen', es: 'Todo guardado' },
  'Nothing changed yet': {
    fr: 'Rien de modifié pour l’instant',
    de: 'Noch nichts geändert',
    nl: 'Nog niets gewijzigd',
    es: 'Aún no hay cambios',
  },
  'Last synced': { fr: 'Dernière synchronisation', de: 'Zuletzt abgeglichen', nl: 'Laatst gesynchroniseerd', es: 'Última sincronización' },
  'not needed yet': { fr: 'pas encore nécessaire', de: 'noch nicht nötig', nl: 'nog niet nodig', es: 'aún no hace falta' },
  'not since Home started': {
    fr: 'pas depuis le démarrage de l’accueil',
    de: 'nicht, seit Home läuft',
    nl: 'niet sinds Home is gestart',
    es: 'no desde que arrancó Inicio',
  },
  'Saved copies': { fr: 'Sauvegardes', de: 'Sicherungen', nl: 'Back-ups', es: 'Copias guardadas' },
  'None yet': { fr: 'Aucune pour l’instant', de: 'Noch keine', nl: 'Nog geen', es: 'Aún ninguna' },
  'Newest copy': { fr: 'La plus récente', de: 'Neueste Sicherung', nl: 'Nieuwste back-up', es: 'La más reciente' },
  'Oldest copy': { fr: 'La plus ancienne', de: 'Älteste Sicherung', nl: 'Oudste back-up', es: 'La más antigua' },
  'Unreadable copies': { fr: 'Sauvegardes illisibles', de: 'Unlesbare Sicherungen', nl: 'Onleesbare back-ups', es: 'Copias ilegibles' },
  'unknown': { fr: 'inconnu', de: 'unbekannt', nl: 'onbekend', es: 'desconocido' },
  'just now': { fr: 'à l’instant', de: 'gerade eben', nl: 'zojuist', es: 'ahora mismo' },
  '%s min ago': { fr: 'il y a %s min', de: 'vor %s Min.', nl: '%s min geleden', es: 'hace %s min' },
  '%s h ago': { fr: 'il y a %s h', de: 'vor %s Std.', nl: '%s uur geleden', es: 'hace %s h' },
  '1 day ago': { fr: 'il y a 1 jour', de: 'vor 1 Tag', nl: '1 dag geleden', es: 'hace 1 día' },
  '%s days ago': { fr: 'il y a %s jours', de: 'vor %s Tagen', nl: '%s dagen geleden', es: 'hace %s días' },
  'Compare a copy': {
    fr: 'Comparer une sauvegarde',
    de: 'Sicherung vergleichen',
    nl: 'Een back-up vergelijken',
    es: 'Comparar una copia',
  },
  'What would change': { fr: 'Ce qui changerait', de: 'Was sich ändern würde', nl: 'Wat er zou veranderen', es: 'Lo que cambiaría' },
  'Nothing would change': {
    fr: 'Rien ne changerait',
    de: 'Nichts würde sich ändern',
    nl: 'Er zou niets veranderen',
    es: 'No cambiaría nada',
  },
  '1 change': { fr: '1 changement', de: '1 Änderung', nl: '1 wijziging', es: '1 cambio' },
  '%s changes': { fr: '%s changements', de: '%s Änderungen', nl: '%s wijzigingen', es: '%s cambios' },
  'another order': { fr: 'autre ordre', de: 'andere Reihenfolge', nl: 'andere volgorde', es: 'otro orden' },
  'Without your latest changes': {
    fr: 'Sans vos dernières modifications',
    de: 'Ohne deine letzten Änderungen',
    nl: 'Zonder je laatste wijzigingen',
    es: 'Sin tus últimos cambios',
  },
  'to go back': { fr: 'pour revenir en arrière', de: 'zum Zurückgehen', nl: 'om terug te gaan', es: 'para volver atrás' },
  'This copy is no longer there': {
    fr: 'Cette sauvegarde n’existe plus',
    de: 'Diese Sicherung gibt es nicht mehr',
    nl: 'Deze back-up is er niet meer',
    es: 'Esta copia ya no existe',
  },
  'This copy cannot be read': {
    fr: 'Cette sauvegarde est illisible',
    de: 'Diese Sicherung ist nicht lesbar',
    nl: 'Deze back-up is niet leesbaar',
    es: 'Esta copia no se puede leer',
  },
  'Could not compare': {
    fr: 'Comparaison impossible',
    de: 'Vergleich nicht möglich',
    nl: 'Vergelijken is niet gelukt',
    es: 'No se pudo comparar',
  },
  'Dashboard': { fr: 'Tableau de bord', de: 'Dashboard', nl: 'Dashboard', es: 'Panel' },
  'Widgets': { fr: 'Widgets', de: 'Widgets', nl: 'Widgets', es: 'Widgets' },
  'Sunrise and sunset': {
    fr: 'Lever et coucher du soleil',
    de: 'Sonnenauf- und -untergang',
    nl: 'Zonsopkomst en -ondergang',
    es: 'Salida y puesta del sol',
  },
  'Sunrise': { fr: 'Lever', de: 'Aufgang', nl: 'Opkomst', es: 'Salida' },
  'Sunset': { fr: 'Coucher', de: 'Untergang', nl: 'Ondergang', es: 'Puesta' },
  'OK to choose a city': {
    fr: 'OK pour choisir une ville',
    de: 'OK, um eine Stadt zu wählen',
    nl: 'OK om een stad te kiezen',
    es: 'OK para elegir una ciudad',
  },
  'Forecast': { fr: 'Prévisions', de: 'Vorhersage', nl: 'Verwachting', es: 'Previsión' },
  'No data right now': {
    fr: 'Pas de données pour l’instant',
    de: 'Zurzeit keine Daten',
    nl: 'Nu geen gegevens',
    es: 'Sin datos por ahora',
  },
  'not up to date': { fr: 'pas à jour', de: 'nicht aktuell', nl: 'niet actueel', es: 'no actualizado' },
  'Today': { fr: 'Aujourd’hui', de: 'Heute', nl: 'Vandaag', es: 'Hoy' },
  'Loading...': { fr: 'Chargement...', de: 'Wird geladen...', nl: 'Laden...', es: 'Cargando...' },
  'World clocks': { fr: 'Heures du monde', de: 'Weltuhren', nl: 'Wereldklokken', es: 'Horas del mundo' },
  'Favourite channels': { fr: 'Chaînes favorites', de: 'Lieblingssender', nl: 'Favoriete zenders', es: 'Canales favoritos' },
  'OK to choose the cities': {
    fr: 'OK pour choisir les villes',
    de: 'OK, um Städte zu wählen',
    nl: 'OK om steden te kiezen',
    es: 'OK para elegir ciudades',
  },
  'No favourites yet': {
    fr: 'Pas encore de favoris',
    de: 'Noch keine Favoriten',
    nl: 'Nog geen favorieten',
    es: 'Aún no hay favoritos',
  },
  'Set up Live TV first': {
    fr: 'Configurez d’abord Live TV',
    de: 'Richte zuerst Live TV ein',
    nl: 'Stel eerst Live TV in',
    es: 'Configura antes Live TV',
  },
  'No programme information': {
    fr: 'Pas de programme',
    de: 'Keine Programmangaben',
    nl: 'Geen programmagegevens',
    es: 'Sin información del programa',
  },
  'London': { fr: 'Londres', de: 'London', nl: 'Londen', es: 'Londres' },
  'Athens': { fr: 'Athènes', de: 'Athen', nl: 'Athene', es: 'Atenas' },
  'Delhi': { fr: 'Delhi', de: 'Delhi', nl: 'Delhi', es: 'Delhi' },
  'Beijing': { fr: 'Pékin', de: 'Peking', nl: 'Peking', es: 'Pekín' },
  'Singapore': { fr: 'Singapour', de: 'Singapur', nl: 'Singapore', es: 'Singapur' },
  'Dubai': { fr: 'Dubaï', de: 'Dubai', nl: 'Dubai', es: 'Dubái' },
  'New York': { fr: 'New York', de: 'New York', nl: 'New York', es: 'Nueva York' },
  'Tokyo': { fr: 'Tokyo', de: 'Tokio', nl: 'Tokio', es: 'Tokio' },
  'Sydney': { fr: 'Sydney', de: 'Sydney', nl: 'Sydney', es: 'Sídney' },
  'Johannesburg': { fr: 'Johannesburg', de: 'Johannesburg', nl: 'Johannesburg', es: 'Johannesburgo' },
  'Istanbul': { fr: 'Istanbul', de: 'Istanbul', nl: 'Istanbul', es: 'Estambul' },
  'Los Angeles': { fr: 'Los Angeles', de: 'Los Angeles', nl: 'Los Angeles', es: 'Los Ángeles' },
  'Calendar': { fr: 'Agenda', de: 'Kalender', nl: 'Agenda', es: 'Calendario' },
  'TV health': { fr: 'État du téléviseur', de: 'Zustand des Fernsehers', nl: 'Toestand van de tv', es: 'Estado del televisor' },
  'Enter its address on a paired device': {
    fr: 'Saisissez son adresse sur un appareil associé',
    de: 'Gib die Adresse auf einem gekoppelten Gerät ein',
    nl: 'Voer het adres in op een gekoppeld apparaat',
    es: 'Introduce su dirección en un dispositivo vinculado',
  },
  'Nothing planned': { fr: 'Rien de prévu', de: 'Nichts geplant', nl: 'Niets gepland', es: 'Nada previsto' },
  'Busy': { fr: 'Occupé', de: 'Belegt', nl: 'Bezet', es: 'Ocupado' },
  'Now': { fr: 'En cours', de: 'Jetzt', nl: 'Nu', es: 'Ahora' },
  'Cable': { fr: 'Câble', de: 'Kabel', nl: 'Kabel', es: 'Cable' },
  'The top bar is full': {
    fr: 'La barre du haut est pleine',
    de: 'Die obere Leiste ist voll',
    nl: 'De balk bovenaan is vol',
    es: 'La barra superior está llena',
  },
  'Keep all buttons': {
    fr: 'Garder tous les boutons',
    de: 'Alle Schaltflächen behalten',
    nl: 'Alle knoppen houden',
    es: 'Conservar todos los botones',
  },
  'OK to replace': { fr: 'OK pour remplacer', de: 'OK zum Ersetzen', nl: 'OK om te vervangen', es: 'OK para reemplazar' },
  'Hidden now, OK to replace': {
    fr: 'Masqué pour l’instant, OK pour remplacer',
    de: 'Zurzeit ausgeblendet, OK zum Ersetzen',
    nl: 'Nu verborgen, OK om te vervangen',
    es: 'Oculto ahora, OK para reemplazar',
  },
  'The top buttons have changed': {
    fr: 'Les boutons du haut ont changé',
    de: 'Die oberen Schaltflächen haben sich geändert',
    nl: 'De knoppen bovenaan zijn veranderd',
    es: 'Los botones superiores han cambiado',
  },
  'Actions are not available': {
    fr: 'Les actions ne sont pas disponibles',
    de: 'Aktionen sind nicht verfügbar',
    nl: 'Acties zijn niet beschikbaar',
    es: 'Las acciones no están disponibles',
  },
  'Actions': { fr: 'Actions', de: 'Aktionen', nl: 'Acties', es: 'Acciones' },
  'Asks first': { fr: 'Demande d’abord', de: 'Fragt zuerst', nl: 'Vraagt eerst', es: 'Pregunta antes' },
  'Make them on a paired device': {
    fr: 'Créez-les sur un appareil associé',
    de: 'Lege sie auf einem gekoppelten Gerät an',
    nl: 'Maak ze op een gekoppeld apparaat',
    es: 'Créalas en un dispositivo vinculado',
  },
  'Action': { fr: 'Action', de: 'Aktion', nl: 'Actie', es: 'Acción' },
  'Removed action': { fr: 'Action supprimée', de: 'Entfernte Aktion', nl: 'Verwijderde actie', es: 'Acción eliminada' },
  'Yes, run it': { fr: 'Oui, lancer', de: 'Ja, ausführen', nl: 'Ja, uitvoeren', es: 'Sí, ejecutar' },
  'It was changed. Look at it again': {
    fr: 'Elle a été modifiée. Vérifiez-la',
    de: 'Sie wurde geändert. Bitte noch einmal ansehen',
    nl: 'De actie is gewijzigd. Bekijk hem opnieuw',
    es: 'Ha cambiado. Revísala de nuevo',
  },
  'Another action is still running': {
    fr: 'Une autre action est en cours',
    de: 'Eine andere Aktion läuft noch',
    nl: 'Er loopt nog een andere actie',
    es: 'Otra acción sigue en curso',
  },
  'Step %s did not work': {
    fr: 'L’étape %s n’a pas fonctionné',
    de: 'Schritt %s hat nicht funktioniert',
    nl: 'Stap %s is niet gelukt',
    es: 'El paso %s no funcionó',
  },
  'Could not run it': {
    fr: 'Impossible de la lancer',
    de: 'Konnte nicht ausgeführt werden',
    nl: 'Uitvoeren is niet gelukt',
    es: 'No se pudo ejecutar',
  },
  'Script': { fr: 'Script', de: 'Skript', nl: 'Script', es: 'Script' },
  'Scene': { fr: 'Scène', de: 'Szene', nl: 'Scène', es: 'Escena' },
  'Picture': { fr: 'Image', de: 'Bild', nl: 'Beeld', es: 'Imagen' },
  'Sound': { fr: 'Son', de: 'Ton', nl: 'Geluid', es: 'Sonido' },
  'Sleep timer': { fr: 'Arrêt programmé', de: 'Sleep-Timer', nl: 'Slaaptimer', es: 'Temporizador' },
  'No data yet': { fr: 'Pas encore de données', de: 'Noch keine Daten', nl: 'Nog geen gegevens', es: 'Aún no hay datos' },
  'Remove': { fr: 'Retirer', de: 'Entfernen', nl: 'Verwijderen', es: 'Quitar' },
  'Another size': { fr: 'Autre taille', de: 'Andere Größe', nl: 'Ander formaat', es: 'Otro tamaño' },
  'Move': { fr: 'Déplacer', de: 'Verschieben', nl: 'Verplaatsen', es: 'Mover' },
  'Hide private details from phones': {
    fr: 'Détails masqués aux téléphones',
    de: 'Private Details vor Handys verbergen',
    nl: 'Privédetails verbergen voor telefoons',
    es: 'Ocultar datos a los móviles',
  },
  'Calendar titles': { fr: 'Titres de l’agenda', de: 'Titel im Kalender', nl: 'Titels in de agenda', es: 'Títulos del calendario' },
  'A paired device sees this screen': {
    fr: 'Un appareil associé voit cet écran',
    de: 'Ein gekoppeltes Gerät sieht diesen Bildschirm',
    nl: 'Een gekoppeld apparaat ziet dit scherm',
    es: 'Un dispositivo vinculado ve esta pantalla',
  },
  'There is no room for it': { fr: 'Il n’y a pas de place', de: 'Dafür ist kein Platz', nl: 'Er is geen plaats voor', es: 'No hay sitio' },
  'Move it with the arrows. OK keeps the place, Back does not.': {
    fr: 'Déplacez-le avec les flèches. OK garde la place, Retour annule.',
    de: 'Mit den Pfeilen verschieben. OK behält den Platz, Zurück nicht.',
    nl: 'Verplaats hem met de pijlen. OK bewaart de plek, Terug niet.',
    es: 'Muévelo con las flechas. OK guarda el sitio, Atrás no.',
  },
  // Try the buttons (tryout.rs)
  'Pressed once': { fr: 'Un appui', de: 'Einmal gedrückt', nl: 'Eén keer gedrukt', es: 'Una pulsación' },
  'Try the buttons': { fr: 'Essayer les touches', de: 'Tasten ausprobieren', nl: 'Knoppen uitproberen', es: 'Probar los botones' },
  'Shows what they do, without doing it': {
    fr: 'Montre ce qu’elles font, sans le faire',
    de: 'Zeigt, was sie tun, ohne es zu tun',
    nl: 'Laat zien wat ze doen, zonder het te doen',
    es: 'Muestra lo que hacen, sin hacerlo',
  },
  'Stop trying': { fr: 'Terminer l’essai', de: 'Ausprobieren beenden', nl: 'Stoppen met uitproberen', es: 'Terminar la prueba' },
  'One moment…': { fr: 'Un instant…', de: 'Einen Moment…', nl: 'Een ogenblik…', es: 'Un momento…' },
  'Press a button': { fr: 'Appuyez sur une touche', de: 'Drücke eine Taste', nl: 'Druk op een knop', es: 'Pulsa un botón' },
  'With the remote, or choose one here.': {
    fr: 'Avec la télécommande, ou choisissez-en une ici.',
    de: 'Auf der Fernbedienung, oder hier eine wählen.',
    nl: 'Op de afstandsbediening, of kies er hier een.',
    es: 'En el mando, o elige uno aquí.',
  },
  'Choose a button': { fr: 'Choisissez une touche', de: 'Taste wählen', nl: 'Kies een knop', es: 'Elige un botón' },
  'This press leads to': {
    fr: 'Cet appui mène à',
    de: 'Dieser Tastendruck führt zu',
    nl: 'Deze druk op de knop leidt naar',
    es: 'Esta pulsación lleva a',
  },
  'The button’s own function': {
    fr: 'La fonction d’origine de la touche',
    de: 'Die eigene Funktion der Taste',
    nl: 'De eigen functie van de knop',
    es: 'La función propia del botón',
  },
  'Calm uses this button itself': {
    fr: 'Calm utilise lui-même cette touche',
    de: 'Calm benutzt diese Taste selbst',
    nl: 'Calm gebruikt deze knop zelf',
    es: 'Calm usa este botón',
  },
  'Rule': { fr: 'Règle\u00a0', de: 'Regel', nl: 'Regel', es: 'Regla' },
  'Everywhere': { fr: 'Partout', de: 'Überall', nl: 'Overal', es: 'En todas partes' },
  'Any HDMI device': {
    fr: 'Tout appareil HDMI',
    de: 'Jedes HDMI-Gerät',
    nl: 'Elk HDMI-apparaat',
    es: 'Cualquier dispositivo HDMI',
  },
  'As if this were open': {
    fr: 'Comme si c’était ouvert',
    de: 'Als wäre das geöffnet',
    nl: 'Alsof dit open is',
    es: 'Como si estuviera abierto',
  },
  'Nothing opens. This only predicts what is set: it cannot check the other device, or whether an app will open.': {
    fr: 'Rien ne s’ouvre. L’essai prévoit seulement ce qui est réglé : il ne peut vérifier ni l’autre appareil, ni si une app s’ouvrira.',
    de: 'Nichts wird geöffnet. Das sagt nur voraus, was eingestellt ist: Ob das andere Gerät reagiert oder eine App startet, lässt sich hier nicht prüfen.',
    nl: 'Er gaat niets open. Dit voorspelt alleen wat is ingesteld: het kan het andere apparaat niet controleren, en ook niet of een app opengaat.',
    es: 'No se abre nada. Solo predice lo que está configurado: no puede comprobar el otro dispositivo ni si una app se abrirá.',
  },
  'Back ends the test, and so does a minute without a press.': {
    fr: 'Retour met fin à l’essai, tout comme une minute sans appui.',
    de: 'Zurück beendet den Test, ebenso eine Minute ohne Tastendruck.',
    nl: 'Terug stopt de test, net als een minuut zonder druk op een knop.',
    es: 'Atrás termina la prueba, igual que un minuto sin pulsar nada.',
  },
  'The test has ended': { fr: 'L’essai est terminé', de: 'Der Test ist beendet', nl: 'De test is afgelopen', es: 'La prueba ha terminado' },
  'The buttons are being tried somewhere else': {
    fr: 'Les touches sont essayées ailleurs',
    de: 'Die Tasten werden gerade woanders ausprobiert',
    nl: 'De knoppen worden nu ergens anders uitgeprobeerd',
    es: 'Los botones se están probando en otro lugar',
  },
  'offline': { fr: 'hors ligne', de: 'offline', nl: 'offline', es: 'sin conexión' },
};
const text = { fr: {}, de: {}, nl: {}, es: {} };
for (const table of [context.TX, context.TXL])
  for (const lang of Object.keys(table || {}))
    if (text[lang]) for (const key of Object.keys(table[lang])) text[lang][key] ??= String(table[lang][key]);
// Classic's t() prefers TX, then TXL
for (const lang of Object.keys(text)) {
  for (const key of Object.keys(own)) text[lang][key] = own[key][lang];
  for (const [key, to] of Object.entries(WORDS)) if (to[lang]) text[lang][key] = to[lang];
  for (const name of Object.values(NAMES)) text[lang][name.en] = name[lang];
}
for (const table of [WORDS, AMERICAN])
  for (const key of Object.keys(table)) if (!(key in text.de) && !(key in own)) throw Error('No such text any more: ' + key);
text['en-US'] = AMERICAN;

const locales = {};
const list = 'en-GB en-US en-CA en-AU fr-FR fr-CH fr-BE fr-CA de-DE de-CH de-AT nl-NL nl-BE es-ES es-MX es-AR es-US'.split(' ');
for (const loc of list) {
  const day = n => new Date(Date.UTC(2023, 0, 1 + n, 12)); // 1 January 2023 was a Sunday
  const options = { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' };
  const part = (date, type) => new Intl.DateTimeFormat(loc, options).formatToParts(date).find(p => p.type === type).value;
  const time = (hour, cycle) => {
    const o = { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' };
    if (cycle) o.hourCycle = cycle;
    return new Intl.DateTimeFormat(loc, o);
  };
  const at = hour => new Date(Date.UTC(2023, 0, 1, hour, 5));
  const shape = cycle =>
    [9, 21].map(h =>
      time(h, cycle)
        .formatToParts(at(h))
        .map(p => ({ hour: p.value.length > 1 && p.value[0] === '0' ? '{hh}' : '{h}', minute: '{mm}' })[p.type] || p.value)
        .join('')
    );
  locales[loc] = {
    days: [0, 1, 2, 3, 4, 5, 6].map(n => part(day(n), 'weekday')),
    short: [0, 1, 2, 3, 4, 5, 6].map(n =>
      new Intl.DateTimeFormat(loc, { weekday: 'short', timeZone: 'UTC' }).format(day(n)).replace('.', '')
    ),
    months: Array.from({ length: 12 }, (_, m) => part(new Date(Date.UTC(2023, m, 1, 12)), 'month')),
    date: new Intl.DateTimeFormat(loc, options)
      .formatToParts(day(0))
      .map(p => ({ weekday: '{weekday}', day: '{day}', month: '{month}' })[p.type] || p.value)
      .join(''),
    twelve: time(9).resolvedOptions().hourCycle === 'h12',
    // Recent ICU drops the zero of 09:05 that the TV's browser and the CLDR short pattern keep. Spanish has none.
    h23: loc.startsWith('es') ? '{h}:{mm}' : '{hh}:{mm}',
    h12: shape('h12'),
    decimal: new Intl.NumberFormat(loc).formatToParts(1.5).find(p => p.type === 'decimal').value,
  };
}
writeFileSync(new URL('../art/words.json', import.meta.url), JSON.stringify({ text, locales }, null, 1) + '\n');
console.log(
  Object.entries(text)
    .map(([l, t]) => l + ' ' + Object.keys(t).length)
    .join(', ')
);
