// What hides private things in text that people share: the report (sharelog.js) and the last operations of the service (diag.js).
// tools/diagnose.sh does the same with perl on a computer: change both.
//   text(t) -> addresses without their login, path and question, IP and MAC addresses, the values of tokens, keys, passwords and user names
//   op(t)   -> one operation (a request, a command): the login goes, the rest of the path stays to say what was asked
const SECRET = '[\\w.-]*(?:token|passw(?:or)?d|secret|api_?key|user_?name|psk|authorization)|key|pass|user|bearer';

// "scheme://user:password@host:port/path?query": the host at most. A password can hold a "/" or an "@": then the host cannot be told from it
const INSIDE = /\b(?:https?|rtmps?)%3A%2F%2F[^\s"'<>&]+/gi; // an address in the question of another one
const URLS = /\b((?:https?|rtmps?|rtsps?|wss?|ftps?|mms|udp|rtp|srt):\/\/)((?:\\.|[^\s"<>\\])+)/gi;
function host(rest) {
  const end = rest.search(/[/?#]/),
    before = end < 0 ? rest : rest.slice(0, end),
    after = end < 0 ? '' : rest.slice(end);
  if (after.indexOf('@') >= 0) return '';
  const m = /^(\[[0-9a-f:.]+\]|[^:]*)/i.exec(before.slice(before.lastIndexOf('@') + 1));
  return m ? m[1] : '';
}
const isLocal = ip => ip === '127.0.0.1' || ip === '0.0.0.0';
const url = (_, scheme, rest) => {
  const h = host(rest);
  return !h ? scheme + '…' : scheme + (/^\[|^\d+(?:\.\d+){3}$/.test(h) && !isLocal(h) ? 'x.x.x.x' : h) + '/…';
};
// the address of a channel, a film or an episode without its host: /live/user/password/12.ts, /user/password/12.ts
const paths = t =>
  t
    .replace(/\/(live|movie|series|timeshift)\/[^/\s"'<>]+\/[^/\s"'<>]+/g, '/$1/*/*')
    .replace(/(^|[\s"'=(,]|:\/\/[^/\s"'<>]+)\/[^/\s"'<>]+\/[^/\s"'<>]+\/(\d+(?:\.\w{2,4})?)(?=$|[\s"'?),|\\])/gm, '$1/*/*/$2');
const pairs = t =>
  t
    .replace(/\bBearer [\w.~+/=-]+/g, 'Bearer …')
    .replace(/\b(username|password|passwd|pass|token|access_token|api_?key|secret)=(?!…)[^\s&"'<>]+/gi, '$1=…');

function text(t) {
  return pairs(paths(String(t).replace(INSIDE, '<address>').replace(URLS, url)))
    .replace(new RegExp('("(?:' + SECRET + ')"\\s*:\\s*")(?:\\\\.|[^"\\\\])*', 'gi'), '$1…')
    .replace(new RegExp('("(?:' + SECRET + ')"\\s*:\\s*)-?\\d[\\d.]*', 'gi'), '$1"…"')
    .replace(new RegExp('(\\\\"(?:' + SECRET + ')\\\\"\\s*:\\s*\\\\")(?:\\\\\\\\\\\\"|\\\\\\\\|[^"\\\\])*', 'gi'), '$1…') // JSON inside JSON
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, ip => (isLocal(ip) ? ip : 'x.x.x.x'))
    .replace(/\b[0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5}\b/g, 'xx:xx:xx:xx:xx:xx');
}
function op(t) {
  return pairs(
    paths(
      String(t)
        .replace(INSIDE, '<address>')
        .replace(URLS, (_, scheme, rest) => {
          const h = host(rest),
            at = rest.search(/[/?#]/),
            path = at < 0 ? '' : rest.slice(at).split(/[?#]/)[0];
          if (!h) return scheme + '…';
          const port = /^(?:\[[^\]]*\]|[^:]*):(\d+)$/.exec(rest.slice(0, at < 0 ? rest.length : at).replace(/^.*@/, ''));
          return scheme + h + (port ? ':' + port[1] : '') + path;
        })
    )
  );
}
module.exports = { text, op };
