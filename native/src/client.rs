//! The connection to the service on this TV: HTTP on the loopback address, one short
//! thread for each request, so drawing never waits. Replies come back through
//! `replies`, and `wake` ends the wait for the next event.
//!
//! Home writes only what it says itself. Requests that change Classic's settings,
//! its theme or the takeover of LG's Home are refused here, whoever asks for them.
use crate::{
    icons::Art,
    pictures::{self, Picture},
    service::{self, Call},
    startup::write_whole,
};
use serde_json::{Value, json};
use std::{
    io::{Error, ErrorKind, Read, Write},
    net::{Shutdown, SocketAddr, TcpStream},
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        mpsc::{Receiver, Sender, channel},
    },
    time::{Duration, Instant},
};

/// Loopback only. The service listens nowhere else.
pub const ADDRESS: ([u8; 4], u16) = ([127, 0, 0, 1], 8765);
const LINES: usize = 12;
const LIMIT: usize = 4 * 1024 * 1024;
const CONNECT: Duration = Duration::from_millis(1500);

/// What may be changed through the service. Everything else is read only.
const WRITES: [&str; 17] = [
    "/api/native/actions",
    "/api/presses",
    "/api/native/guest",
    "/api/native/masks",
    "/api/launch",
    "/api/switch/open",
    "/api/power/off",
    "/api/uninstall",
    "/api/house",
    "/api/quick",
    "/api/remap",
    "/api/running/close",
    "/api/vpn",
    "/api/vpn/",
    "/api/phone/",
    "/api/native/copies",
    "/api/native/profile",
];
pub fn allowed(call: &Call) -> bool {
    let plain = call.path.starts_with('/')
        && call.path.len() < 512
        && call.path.bytes().all(|b| b.is_ascii_graphic());
    let write = |w: &str| call.path == w || (w.ends_with('/') && call.path.starts_with(w));
    plain && (call.body.is_none() || WRITES.iter().any(|w| write(w)))
}

/// What a reply belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Key {
    /// The apps and settings, for the start with this number.
    Load(u64),
    /// A request of Home, by its token.
    Ask(u64),
    /// An app opened without waiting for the service's list.
    Start,
    /// The apps of the TV, asked without the service.
    Inventory,
    /// The icon of an app, by a number of the asker's own.
    Icon(u64),
    /// One of the person's own pictures.
    Picture,
    Hello,
    Profile,
    Keep,
}
#[derive(Debug)]
pub struct Reply {
    pub key: Key,
    /// Only present for complete, valid HTTP replies. Local results have no status.
    pub status: Option<u16>,
    /// None without an answer, or with one that is not JSON.
    pub body: Option<Value>,
    pub art: Option<Art>,
    pub picture: Option<Picture>,
    /// Something answered at all.
    pub reached: bool,
}
impl Reply {
    fn new(key: Key, body: Option<Value>, reached: bool) -> Self {
        Self {
            key,
            status: None,
            body,
            art: None,
            picture: None,
            reached,
        }
    }
    // Keep the original error payload available to the transport's caller, but
    // never let a success-shaped error become a profile, app list or receipt.
    pub(crate) fn for_home(mut self) -> Self {
        if self.status.is_some_and(|s| !(200..300).contains(&s)) {
            self.body = self.body.and_then(|b| match self.key {
                Key::Keep
                    if self.status == Some(409)
                        && b["conflicts"].is_array()
                        && b["revision"].is_u64() =>
                {
                    Some(b)
                }
                Key::Ask(_) if b["returnValue"] == false => {
                    Some(json!({"returnValue":false,"error":b["error"]}))
                }
                Key::Ask(_) if b["error"].is_string() => {
                    Some(json!({"error":b["error"], "action":b["action"], "done":b["done"]}))
                }
                Key::Start => Some(b), // synthesised locally
                _ => None,
            });
        }
        self
    }
}
#[derive(Default)]
struct Slot {
    socket: Option<TcpStream>,
    closed: bool,
}
type Line = Arc<Mutex<Slot>>;

/// LG's own command for apps, used only when the service does not answer. A process of
/// its own: Home keeps the single registration that SDL made.
#[derive(Debug, Clone, Default)]
pub struct Platform {
    pub programs: Vec<PathBuf>,
}
impl Platform {
    pub fn tv() -> Self {
        Self {
            programs: vec!["/usr/bin/luna-send-pub".into(), "/usr/bin/luna-send".into()],
        }
    }
    fn call(&self, method: &str, body: &Value) -> Option<Value> {
        let uri = format!("luna://com.webos.applicationManager/{method}");
        for program in &self.programs {
            let child = Command::new(program)
                .args(["-n", "1", "-w", "3000", &uri, &body.to_string()])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .stdout(Stdio::piped())
                .spawn();
            let Ok(child) = child else {
                continue;
            };
            let reply = child.wait_with_output().ok().and_then(|r| read(&r.stdout));
            // Inventory is read-only. Once a launch process started, even an
            // empty or broken reply must never lead to another invocation.
            if method == "launch" {
                return Some(reply.unwrap_or(Value::Null));
            }
            if service::done(reply.as_ref()) {
                return reply;
            }
        }
        None
    }
    /// Whether the app was opened. None when nobody said so.
    fn launch(&self, id: &str) -> Option<bool> {
        self.call("launch", &json!({"id": id}))
            .map_or(Some(false), |answer| launch_result(&answer))
    }
}

pub struct Client {
    address: SocketAddr,
    platform: Platform,
    lines: Vec<(Key, Line)>,
    sender: Sender<(Line, Reply)>,
    replies: Receiver<(Line, Reply)>,
    wake: Arc<dyn Fn() + Send + Sync>,
}
impl Client {
    pub fn new(
        address: SocketAddr,
        platform: Platform,
        wake: impl Fn() + Send + Sync + 'static,
    ) -> Self {
        let (sender, replies) = channel();
        Self {
            address,
            platform,
            lines: vec![],
            sender,
            replies,
            wake: Arc::new(wake),
        }
    }
    /// Run `work` beside the picture and hand its reply over under `key`.
    fn spawn(&mut self, key: Key, work: impl FnOnce(&Mutex<Slot>) -> Reply + Send + 'static) {
        self.spawn_or(Reply::new(key, None, false), work);
    }
    fn spawn_or(
        &mut self,
        failure: Reply,
        work: impl FnOnce(&Mutex<Slot>) -> Reply + Send + 'static,
    ) {
        let key = failure.key;
        let line = Line::default();
        let (sender, wake, mine) = (self.sender.clone(), self.wake.clone(), line.clone());
        let started = self.lines.len() < LINES
            && std::thread::Builder::new()
                .name("service".into())
                .stack_size(512 * 1024)
                .spawn(move || {
                    let reply = work(&mine);
                    let _ = sender.send((mine, reply));
                    wake();
                })
                .is_ok();
        self.lines.push((key, line.clone()));
        if !started {
            let _ = self.sender.send((line, failure));
            (self.wake)();
        }
    }
    pub fn send(&mut self, key: Key, call: Call) {
        let address = self.address;
        let launch = call.path == "/api/launch";
        let failure = Reply::new(key, launch.then(|| json!({"returnValue":false})), false);
        self.spawn_or(failure, move |slot| match exchange(address, &call, slot) {
            Ok(http) => Reply {
                status: Some(http.status),
                ..Reply::new(key, read(&http.body), true)
            },
            Err(Failure::Unavailable) if launch => {
                Reply::new(key, Some(json!({"returnValue":false})), false)
            }
            Err(_) => Reply::new(key, None, false),
        });
    }
    /// The app's icon, ready to draw. A file that is no picture gives none.
    pub fn icon(&mut self, number: u64, id: String) {
        let (address, key) = (self.address, Key::Icon(number));
        self.spawn(key, move |slot| {
            let call = Call::get(format!("/icon/{id}"));
            let bytes = exchange(address, &call, slot);
            let http = bytes.as_ref().ok();
            let art = http
                .filter(|b| b.success())
                .and_then(|b| Art::decode(&id, &b.body));
            Reply {
                art,
                status: http.map(|b| b.status),
                ..Reply::new(key, None, bytes.is_ok())
            }
        });
    }
    /// A picture for the background. The one shown last is kept in `dir`, so that it is
    /// there before the service. The others are asked for when their turn comes. Without
    /// the service one of `others` will do, when it is the one kept.
    pub fn picture(&mut self, id: String, others: Vec<String>, dir: Option<PathBuf>) {
        let address = self.address;
        self.spawn(Key::Picture, move |slot| {
            let name = format!("picture-{id}.jpg");
            let found = |picture, reached| Reply {
                picture,
                ..Reply::new(Key::Picture, None, reached)
            };
            let small = |f: &PathBuf| {
                std::fs::metadata(f).is_ok_and(|m| m.is_file() && m.len() <= pictures::MOST as u64)
            };
            let kept = |id: &str| {
                let file = dir.as_ref()?.join(format!("picture-{id}.jpg"));
                let bytes = Some(file)
                    .filter(small)
                    .and_then(|f| std::fs::read(f).ok())?;
                Picture::decode(id, bytes)
            };
            if let Some(p) = kept(&id) {
                return found(Some(p), true);
            }
            let call = Call::get(format!("/api/native/picture/{id}"));
            let Ok(http) = exchange(address, &call, slot) else {
                return found(others.iter().find_map(|id| kept(id)), false);
            };
            let status = Some(http.status);
            let picture = http
                .success()
                .then(|| Picture::decode(&id, http.body))
                .flatten();
            if picture.is_none() && status != Some(404) {
                return Reply {
                    status,
                    ..found(others.iter().find_map(|id| kept(id)), true)
                };
            }
            if let (Some(p), Some(dir)) = (&picture, &dir)
                && write_whole(dir, &name, p.jpeg()).is_ok()
            {
                for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                    let old = f.file_name().into_string().unwrap_or_default();
                    if old
                        .strip_prefix("picture-")
                        .and_then(|n| n.strip_suffix(".jpg"))
                        .is_some_and(pictures::valid)
                        && old != name
                    {
                        let _ = std::fs::remove_file(f.path());
                    }
                }
            }
            Reply {
                status,
                ..found(picture, true)
            }
        });
    }
    /// Open an app. The service comes first: it knows what LG's Home needs and remembers
    /// the app for Switch. LG's command follows only when the service was not reached.
    /// A start that may have worked is never tried a second time.
    pub fn start(&mut self, id: String) {
        let (address, platform) = (self.address, self.platform.clone());
        let failure = Reply::new(
            Key::Start,
            Some(json!({"id":id,"returnValue":false})),
            false,
        );
        self.spawn_or(failure, move |slot| {
            let call = Call::launch(&id, Value::Null);
            let response = exchange(address, &call, slot);
            let status = response.as_ref().ok().map(|r| r.status);
            let good = match response {
                Ok(reply) if !reply.success() => Some(false),
                Ok(reply) => read(&reply.body).as_ref().and_then(launch_result),
                Err(Failure::Unavailable) => platform.launch(&id),
                Err(Failure::Unconfirmed) => None,
            };
            let body = json!({"id": id, "returnValue": good});
            Reply {
                status,
                ..Reply::new(Key::Start, Some(body), true)
            }
        });
    }
    /// Open an app with LG's command alone. For a service that has not answered for long: a
    /// request could wait there and open the app a second time, much later.
    pub fn start_without(&mut self, id: String) {
        let platform = self.platform.clone();
        let refused = Some(json!({"id": id, "returnValue": false}));
        self.spawn_or(Reply::new(Key::Start, refused, false), move |_| {
            let body = json!({"id": id, "returnValue": platform.launch(&id)});
            Reply::new(Key::Start, Some(body), true)
        });
    }
    pub fn inventory(&mut self) {
        let platform = self.platform.clone();
        self.spawn(Key::Inventory, move |_| {
            let reply = platform
                .call("listLaunchPoints", &json!({}))
                .or_else(|| platform.call("listApps", &json!({})));
            let reached = reply.is_some();
            Reply::new(Key::Inventory, reply, reached)
        });
    }
    /// Only the latest question about the apps counts.
    pub fn load(&mut self, seq: u64) {
        let old: Vec<_> = self.lines.iter().map(|l| l.0).collect();
        for key in old.into_iter().filter(|k| matches!(k, Key::Load(_))) {
            self.cancel(key);
        }
        self.send(Key::Load(seq), Call::get("/api/apps"));
    }
    pub fn busy(&self, key: Key) -> bool {
        self.lines.iter().any(|l| l.0 == key)
    }
    /// Close the connection. Its reply is dropped if it is already on the way.
    pub fn cancel(&mut self, key: Key) {
        self.lines.retain(|(k, line)| {
            if *k == key {
                let mut slot = line.lock().unwrap();
                slot.closed = true;
                if let Some(socket) = slot.socket.take() {
                    let _ = socket.shutdown(Shutdown::Both);
                }
            }
            *k != key
        });
    }
    pub fn reply(&mut self) -> Option<Reply> {
        loop {
            let (line, reply) = self.replies.try_recv().ok()?;
            if let Some(i) = self.lines.iter().position(|l| Arc::ptr_eq(&l.1, &line)) {
                self.lines.swap_remove(i);
                return Some(reply);
            }
        }
    }
}
impl Drop for Client {
    fn drop(&mut self) {
        while let Some((key, _)) = self.lines.first() {
            self.cancel(*key);
        }
    }
}

fn read(body: &[u8]) -> Option<Value> {
    serde_json::from_slice(body).ok()
}
fn launch_result(body: &Value) -> Option<bool> {
    if !body["error"].is_null() {
        Some(false)
    } else {
        body["returnValue"].as_bool()
    }
}

#[derive(Debug)]
enum Failure {
    /// Connect failed. No request bytes were sent.
    Unavailable,
    /// Never retry a failed exchange on an established connection.
    Unconfirmed,
}
struct Http {
    status: u16,
    body: Vec<u8>,
}
impl Http {
    fn success(&self) -> bool {
        (200..300).contains(&self.status)
    }

    // The helper answers HTTP/1.0 requests with a length or a closing socket.
    // Reject ambiguous framing rather than decoding a prefix of a larger reply.
    fn parse(mut bytes: Vec<u8>) -> Result<Self, Error> {
        let bad = ErrorKind::InvalidData;
        if bytes.len() > LIMIT {
            return Err(bad.into());
        }
        let end = bytes
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .ok_or(ErrorKind::UnexpectedEof)?;
        if end > 16 * 1024 {
            return Err(bad.into());
        }
        let mut lines = std::str::from_utf8(&bytes[..end])
            .map_err(|_| bad)?
            .split("\r\n");
        let mut first = lines.next().ok_or(bad)?.splitn(3, ' ');
        if !matches!(first.next(), Some("HTTP/1.0" | "HTTP/1.1")) {
            return Err(bad.into());
        }
        let code = first.next().ok_or(bad)?;
        if code.len() != 3
            || !code.bytes().all(|b| b.is_ascii_digit())
            || first
                .next()
                .is_some_and(|v| v.chars().any(char::is_control))
        {
            return Err(bad.into());
        }
        let status = code.parse().map_err(|_| bad)?;
        if !(200..600).contains(&status) {
            return Err(bad.into());
        }
        let mut length = None;
        for line in lines {
            let (key, value) = line.split_once(':').ok_or(bad)?;
            if key.is_empty()
                || !key
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&c))
                || value.bytes().any(|c| c.is_ascii_control() && c != b'\t')
                || key.eq_ignore_ascii_case("transfer-encoding")
            {
                return Err(bad.into());
            }
            if key.eq_ignore_ascii_case("content-length") {
                let n = value.trim_matches([' ', '\t']);
                if length.is_some() || !n.bytes().all(|c| c.is_ascii_digit()) {
                    return Err(bad.into());
                }
                length = Some(n.parse::<usize>().map_err(|_| bad)?);
            }
        }
        let size = bytes.len() - end - 4;
        if length.is_some_and(|n| n != size) || (status == 204 && size != 0) {
            return Err(bad.into());
        }
        bytes.drain(..end + 4);
        Ok(Self {
            status,
            body: bytes,
        })
    }
}
fn exchange(address: SocketAddr, call: &Call, slot: &Mutex<Slot>) -> Result<Http, Failure> {
    if !allowed(call) || !address.ip().is_loopback() {
        return Err(Failure::Unconfirmed);
    }
    let end = Instant::now() + call.budget();
    let socket = TcpStream::connect_timeout(&address, CONNECT).map_err(|_| Failure::Unavailable)?;
    exchange_until(socket, call, slot, end).map_err(|_| Failure::Unconfirmed)
}
fn exchange_until(
    mut socket: TcpStream,
    call: &Call,
    slot: &Mutex<Slot>,
    end: Instant,
) -> Result<Http, Error> {
    let remaining = || {
        end.checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or_else(|| Error::from(ErrorKind::TimedOut))
    };
    {
        let mut slot = slot.lock().unwrap();
        if slot.closed {
            return Err(ErrorKind::Interrupted.into());
        }
        slot.socket = Some(socket.try_clone()?);
    }
    // Version 1.0: the service then ends the connection after its reply, in one piece.
    let agent = concat!("CalmNative/", env!("CARGO_PKG_VERSION"));
    let mut text = match &call.body {
        None => format!("GET {} HTTP/1.0\r\n", call.path),
        Some(body) => {
            let n = body.to_string().len();
            let kind = "Content-Type: application/json";
            format!(
                "POST {} HTTP/1.0\r\n{kind}\r\nContent-Length: {n}\r\n",
                call.path
            )
        }
    };
    text += &format!("Host: 127.0.0.1\r\nUser-Agent: {agent}\r\nConnection: close\r\n\r\n");
    if let Some(body) = &call.body {
        text += &body.to_string();
    }
    // A socket timeout alone starts over after each byte. Charge every
    // partial write and read to one deadline, including connection setup.
    let mut outgoing = text.as_bytes();
    while !outgoing.is_empty() {
        socket.set_write_timeout(Some(CONNECT.min(remaining()?)))?;
        let count = socket.write(outgoing)?;
        if count == 0 {
            return Err(ErrorKind::WriteZero.into());
        }
        outgoing = &outgoing[count..];
    }
    let mut bytes = vec![];
    let mut buf = [0; 16 * 1024];
    loop {
        socket.set_read_timeout(Some(remaining()?))?;
        let n = socket.read(&mut buf)?;
        remaining()?;
        if n == 0 {
            break;
        }
        if bytes.len() + n > LIMIT {
            return Err(ErrorKind::InvalidData.into());
        }
        bytes.extend_from_slice(&buf[..n]);
    }
    Http::parse(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_trickle_cannot_extend_a_deadline_or_shorten_a_long_poll() {
        use std::net::TcpListener;
        let input = Call::get("/api/inputs");
        assert!(Call::get("/api/apps").budget() <= input.budget());
        assert!(input.budget() < Call::get("/api/phone/wait").budget());
        assert!(Call::get("/api/phone/wait").budget().as_secs() > 24);
        assert!(Call::get("/api/native/wait").budget().as_secs() > 50);
        assert!(
            Call::post("/api/native/actions", json!({}))
                .budget()
                .as_secs()
                > 60
        );
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut peer, _) = listener.accept().unwrap();
            let mut buf = [0; 512];
            peer.read_exact(&mut buf[..1]).unwrap();
            for _ in 0..120 {
                if peer.write_all(b"x").is_err() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        });
        let begin = Instant::now();
        let slot = Mutex::new(Slot::default());
        let result = exchange_until(
            TcpStream::connect(address).unwrap(),
            &input,
            &slot,
            begin + Duration::from_millis(250),
        );
        assert!(
            matches!(result,Err(e) if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock))
        );
        assert!(begin.elapsed() < Duration::from_secs(2));
        drop(slot);
        server.join().unwrap();
    }
    #[test]
    fn statuses_keep_conflicts_but_errors_cannot_install_a_profile() {
        for status in [200, 204, 400, 404, 409, 429, 503] {
            let content = if status == 204 {
                String::new()
            } else {
                json!({"profile":{"own":true},"returnValue":true,"revision":7,"conflicts":["theme"]}).to_string()
            };
            let bytes = format!(
                "HTTP/1.1 {status} Example\r\ncOnTent-LenGth: {}\r\n\r\n{content}",
                content.len()
            );
            let http = Http::parse(bytes.into_bytes()).unwrap();
            assert_eq!(http.status, status);
            assert_eq!(http.body, content.as_bytes());
            let reply = |key| {
                Reply {
                    status: Some(http.status),
                    ..Reply::new(key, read(&http.body), true)
                }
                .for_home()
            };
            assert_eq!(reply(Key::Profile).body.is_some(), status == 200);
            let keep = reply(Key::Keep);
            assert_eq!(keep.body.is_some(), matches!(status, 200 | 409));
            if status == 409 {
                assert_eq!(keep.body.unwrap()["conflicts"][0], "theme");
            }
        }
    }

    #[test]
    fn malformed_truncated_and_oversize_replies_are_rejected() {
        for head in [
            "HTTP/1.1 20 OK",
            "HTTP/1.1 2xx OK",
            "HTTP/1.9 200 OK",
            "HTTP/1.0 200 OK\r\nno colon",
            "HTTP/1.0 200 OK\r\nBad name: ok",
            "HTTP/1.0 200 OK\r\nContent-Length: 3",
            "HTTP/1.0 200 OK\r\nContent-Length: 1",
            "HTTP/1.0 200 OK\r\nContent-Length: +2",
            "HTTP/1.0 200 OK\r\nTransfer-Encoding: chunked",
            "HTTP/1.0 200 OK\r\nContent-Length: 2\r\ncontent-length: 2",
            "HTTP/1.0 204 Empty",
        ] {
            assert!(
                Http::parse(format!("{head}\r\n\r\n{{}}").into_bytes()).is_err(),
                "{head}"
            );
        }
        let mut huge = b"HTTP/1.0 200 OK\r\n\r\n".to_vec();
        huge.resize(LIMIT + 1, b'x');
        assert!(Http::parse(huge).is_err());
    }
    #[test]
    fn home_cannot_write_the_settings_of_others() {
        for path in [
            "/api/config",
            "/api/theme/set",
            "/api/theme/revert",
            "/api/manager/options",
            "/api/manager/uninstall",
            "/api/undo",
            "/api/lg-home",
            "/api/frontend-ok",
            "/api/inputs/pin",
            "/api/preload",
            "/api/voice/set",
            "/api/vpnx",
            "/api/launch/x",
        ] {
            assert!(!allowed(&Call::post(path, json!({}))), "{path}");
        }
        for path in [
            "/api/vpn",
            "/api/vpn/pair/stop",
            "/api/native/profile",
            "/api/native/copies",
            "/api/native/guest",
            "/api/native/masks",
        ] {
            assert!(allowed(&Call::post(path, json!({}))), "{path}");
        }
        assert!(allowed(&Call::get("/api/weather?city=rome")));
        for path in ["/a b", "/a\r\nHost: x", "http://x/", "/é", ""] {
            assert!(!allowed(&Call::get(path)), "{path:?}");
        }
    }
}
