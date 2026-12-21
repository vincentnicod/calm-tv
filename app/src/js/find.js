/* Local Find. Build the keyboard only on demand. Search text and results never go to storage. */
var CalmFind = (function () {
  var box = null,
    field,
    board,
    list,
    focused,
    storageKey = 'cytv.find.layout',
    layout = 'QWERTZ',
    pageSize = 5,
    query = '',
    keys,
    row,
    col,
    selected,
    start,
    catalogue,
    matches;

  /* "Clear" on its own already means clear skies in the weather translations. */
  var words = [
      'Find',
      'Apps and inputs',
      'Suggestions',
      'Matches',
      'Space',
      'Clear search',
      'Delete letter',
      'No matches. Try a shorter name.',
    ],
    labels = {
      fr: [
        'Rechercher',
        'Applications et entrées',
        'Suggestions',
        'Résultats',
        'Espace',
        'Effacer',
        'Supprimer une lettre',
        'Aucun résultat. Essayez un nom plus court.',
      ],
      de: [
        'Suchen',
        'Apps und Eingänge',
        'Vorschläge',
        'Treffer',
        'Leertaste',
        'Suche löschen',
        'Zeichen löschen',
        'Keine Treffer. Versuche einen kürzeren Namen.',
      ],
      nl: [
        'Zoeken',
        'Apps en ingangen',
        'Suggesties',
        'Resultaten',
        'Spatie',
        'Zoekopdracht wissen',
        'Letter wissen',
        'Geen resultaten. Probeer een kortere naam.',
      ],
      es: [
        'Buscar',
        'Aplicaciones y entradas',
        'Sugerencias',
        'Resultados',
        'Espacio',
        'Borrar búsqueda',
        'Borrar letra',
        'Sin resultados. Prueba con un nombre más corto.',
      ],
    };
  Object.keys(labels).forEach(function (l) {
    TXL[l] = TXL[l] || {};
    words.forEach(function (k, i) {
      TXL[l][k] = labels[l][i];
    });
  });

  function fold(s) {
    return s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ß/g, 'ss')
      .replace(/œ/g, 'oe')
      .replace(/æ/g, 'ae')
      .replace(/[\s\u2000-\u206f!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~\-]/g, '');
  }
  /* Keep management tools, the launcher itself and OS surfaces out of both remote and phone results. */
  var system = /^(com\.(webos|palm|lge)\.|org\.webosports\.)/i,
    internal =
      /^(__|com\.cleanyourtv\.|org\.webosbrew\.)|(^|\.)(settings|devmode|developer|shell|terminal|hbchannel|safeupdate|appupdateblocker)(\.|$)/i;
  /* Use the displayed name, the installed name and the port number. Pinned HDMI inputs occur in both lists. */
  function entries() {
    var seen = Object.create(null),
      out = [];
    function add(a) {
      var id = a.id;
      if (
        a.sys ||
        a.systemApp === true ||
        a.visible === false ||
        a.off ||
        typeof id !== 'string' ||
        !/^[\w.-]{1,120}$/.test(id) ||
        isHidden(id) ||
        seen[id] ||
        internal.test(id) ||
        (system.test(id) && !(a.input && id === 'com.webos.app.hdmi' + a.input))
      )
        return;
      var label = look(a).label,
        port = a.input ? 'HDMI ' + a.input : '';
      if (!label || (port && fold(label) === fold(port))) return;
      seen[id] = true;
      out.push({ id: id, label: label, input: a.input, name: fold(label), alias: fold(a.title || ''), port: fold(port) });
    }
    (inputs || []).forEach(function (d) {
      if (!d || !(d.port > 0)) return;
      if (d.hdmiPlugIn === false || d.hdmiSignalExist === false) seen[d.appId] = true;
      else add({ id: d.appId, title: devName(d), input: +d.port });
    });
    apps.forEach(add);
    return out;
  }
  function filter() {
    var q = fold(query);
    matches = catalogue.filter(function (a) {
      var pos = a.name.indexOf(q);
      a.rank = !q ? 0 : a.name === q ? 0 : pos === 0 ? 1 : pos > 0 ? 2 : 3;
      return pos >= 0 || a.alias.indexOf(q) >= 0 || a.port.indexOf(q) >= 0;
    });
    matches.sort(function (a, b) {
      return a.rank - b.rank || (usage[b.id] || 0) - (usage[a.id] || 0) || a.label.localeCompare(b.label);
    });
  }
  function node(parent, cls, text) {
    var n = document.createElement('div');
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    parent.appendChild(n);
    return n;
  }
  function control(parent, cls, text, point) {
    var n = node(parent, cls, text);
    n.setAttribute('role', 'button');
    n.onmousemove = function () {
      if (Date.now() - lastKey < 500 || focused === n) return;
      point();
      focus();
    };
    n.onclick = function () {
      point();
      activate();
    };
    return n;
  }
  function keyboard() {
    var z = layout === 'QWERTZ';
    keys = ['1234567890', z ? 'QWERTZUIOPÜ' : 'QWERTYUIOP', z ? 'ASDFGHJKLÖÄ' : 'ASDFGHJKL', z ? 'YXCVBNM' : 'ZXCVBNM'].map(function (s) {
      return s.split('');
    });
    keys.push([layout + ' ⇄', t('Space'), '', t('Clear search')]);
    board.textContent = '';
    keys.forEach(function (line, y) {
      var strip = node(board, 'cf-row');
      line.forEach(function (v, x) {
        var key = control(strip, 'cf-key', v, function () {
          row = y;
          col = x;
          selected = -1;
        });
        // The LG C4 system font shows a placeholder for the Unicode backspace symbol.
        if (y === 4 && x === 2) {
          key.setAttribute('aria-label', t('Delete letter'));
          key.innerHTML =
            '<svg width="44" height="36" viewBox="0 0 32 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M2 12 10 3H30V21H10Z M15 8L23 16 M23 8L15 16"/></svg>';
        }
      });
    });
  }
  function focus() {
    var next = selected < 0 ? board.children[row].children[col] : list.children[selected - start + 1];
    if (next === focused) return;
    if (focused) focused.classList.remove('cf-focus');
    focused = next;
    focused.classList.add('cf-focus');
  }
  function drawResults() {
    /* Replace text nodes instead of repainting old text on Chromium 68. */
    list.textContent = '';
    var heading = node(list, 'cf-heading', query ? t('Matches') : t('Suggestions'));
    if (matches.length > pageSize)
      node(heading, 'cf-count', start + 1 + '–' + Math.min(start + pageSize, matches.length) + ' / ' + matches.length);
    if (!matches.length) node(list, 'cf-empty', t('No matches. Try a shorter name.'));
    matches.slice(start, start + pageSize).forEach(function (a, i) {
      var result = control(list, 'cf-result', undefined, function () {
        selected = start + i;
      });
      node(result, 'cf-icon').innerHTML = svg(a.input ? 'hdmi' : 'grid');
      var title = node(result, 'cf-label');
      node(title, 'cf-name', a.label);
      if (a.input) node(title, 'cf-port', 'HDMI ' + a.input);
    });
    focus();
  }
  /* When a device or app disappears, never send a pending OK to the next item in its place. */
  function refresh() {
    if (!box) return;
    var old = matches[selected];
    catalogue = entries();
    filter();
    selected = old
      ? matches
          .map(function (a) {
            return a.id;
          })
          .indexOf(old.id)
      : -1;
    start = selected < 0 ? 0 : Math.max(0, Math.min(selected - 2, matches.length - pageSize));
    drawResults();
  }
  function edit(value, first) {
    query = value.slice(0, 64).replace(/[\x00-\x1f\x7f]/g, '');
    field.textContent = '';
    node(field, 'cf-text', query);
    filter();
    selected = first && matches.length && fold(query) ? 0 : -1;
    start = 0;
    drawResults();
  }
  function open(value, openFirst) {
    if (!box) {
      try {
        layout = localStorage.getItem(storageKey) === 'QWERTY' ? 'QWERTY' : 'QWERTZ';
      } catch (e) {}
      box = node(document.body, 'cf');
      box.id = 'calm-find';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', t('Find'));
      var head = node(box, 'cf-head', t('Find'));
      node(head, 'cf-sub', t('Apps and inputs'));
      var search = node(box, 'cf-search');
      node(search, 'cf-icon').innerHTML = svg('search');
      field = node(search, 'cf-field');
      board = node(box, 'cf-board');
      list = node(box, 'cf-list');
      keyboard();
      row = 1;
      col = 0;
    }
    catalogue = entries();
    edit(typeof value === 'string' ? value : '', true);
    /* A paired phone can send a separate explicit "Open first" action. Typing alone only focuses a result. */
    if (openFirst === true && selected === 0) activate();
  }
  function close() {
    if (!box) return;
    box.remove();
    box = field = board = list = focused = catalogue = matches = null;
    query = '';
  }
  function activate() {
    if (selected >= 0) {
      var target = matches[selected];
      if (
        !entries().some(function (a) {
          return a.id === target.id && a.input === target.input;
        })
      )
        return refresh();
      close();
      if (target.input) rememberInput(target.input);
      launch(target.id, null, true);
    } else if (row !== 4) edit(query + keys[row][col]);
    else if (col === 0) {
      layout = layout === 'QWERTZ' ? 'QWERTY' : 'QWERTZ';
      try {
        localStorage.setItem(storageKey, layout);
      } catch (e) {}
      keyboard();
    } else if (col === 1) edit(query + ' ');
    else if (col === 2) edit(query.slice(0, -1));
    else edit('');
    if (box) focus();
  }
  function scroll(direction) {
    if (!matches.length) return;
    selected = Math.max(0, Math.min(matches.length - 1, selected + direction));
    if (selected < start || selected >= start + pageSize) {
      start = selected < start ? selected : selected - pageSize + 1;
      drawResults();
    } else focus();
  }
  function key(k, e) {
    if (!box) return false;
    var ch = e && e.key;
    if ((ch === 'Backspace' && k === 8) || k === 46) edit(query.slice(0, -1), true);
    else if (k === 461 || k === 27 || k === 8) close();
    else if (k === 13) {
      if (!(e && e.repeat)) activate();
    } else if (k >= 37 && k <= 40) {
      var d = k < 39 ? -1 : 1;
      if (selected >= 0) {
        if (k === 37) selected = -1;
        else if (k !== 39) scroll(d);
      } else if (k === 37) col = Math.max(0, col - 1);
      else if (k === 39) {
        if (col < keys[row].length - 1) col++;
        else if (matches.length) selected = start;
      } else if (keys[row + d]) {
        col = mapCol(keys[row].length, keys[row + d].length, col);
        row += d;
      }
      focus();
    } else if (e && (e.ctrlKey || e.altKey || e.metaKey)) return false;
    else if (ch && /^[ a-z0-9\u00c0-\u017f]$/i.test(ch)) edit(query + ch, true);
    else if (k >= 96 && k <= 105) edit(query + (k - 96), true);
    else if (k === 32 || (k >= 48 && k <= 57) || (k >= 65 && k <= 90)) edit(query + String.fromCharCode(k), true);
    else return false;
    return true;
  }
  return {
    open: open,
    close: close,
    active: function () {
      return !!box;
    },
    refresh: refresh,
    key: key,
    wheel: function (dy) {
      if (!box || !dy) return false;
      scroll(dy > 0 ? 1 : -1);
      return true;
    },
  };
})();
