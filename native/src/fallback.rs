//! Characters the bundled faces lack: Japanese, Korean, Chinese, Arabic, Hebrew,
//! Cyrillic and symbols. Fonts of the TV are mapped, not loaded, and only once such a
//! character is drawn. Nothing is packaged.
use image::GrayImage;
use std::{
    cell::RefCell,
    collections::HashMap,
    fs::File,
    os::fd::AsRawFd,
    path::{Path, PathBuf},
};
use ttf_parser::{Face, GlyphId, OutlineBuilder};

/// Faces kept open. Each costs address space, and memory only for what is read.
const OPEN: usize = 6;
const MAX_FILE: u64 = 48 * 1024 * 1024;
const MAX_FILES: usize = 400;
/// Searches through every file, so unknown characters cannot cause one each time.
const SEARCHES: u32 = 24;

struct Map {
    path: PathBuf,
    at: *mut libc::c_void,
    len: usize,
}
impl Map {
    fn open(path: &Path) -> Option<Self> {
        let file = File::open(path).ok()?;
        let len = file.metadata().ok().filter(|m| m.is_file())?.len();
        if !(64..=MAX_FILE).contains(&len) {
            return None;
        }
        // SAFETY: a private read-only mapping of a regular file, checked below. It is
        // unmapped once, in drop. The TV's fonts are on a read-only file system.
        let at = unsafe {
            libc::mmap(
                std::ptr::null_mut(),
                len as usize,
                libc::PROT_READ,
                libc::MAP_PRIVATE,
                file.as_raw_fd(),
                0,
            )
        };
        (at != libc::MAP_FAILED).then(|| Self {
            path: path.to_owned(),
            at,
            len: len as usize,
        })
    }
    fn bytes(&self) -> &[u8] {
        // SAFETY: the mapping has this length and lives as long as self.
        unsafe { std::slice::from_raw_parts(self.at.cast(), self.len) }
    }
    fn face(&self) -> Option<Face<'_>> {
        Face::parse(self.bytes(), 0).ok()
    }
}
impl Drop for Map {
    fn drop(&mut self) {
        // SAFETY: exactly the region mapped in open.
        unsafe { libc::munmap(self.at, self.len) };
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Extra {
    file: usize,
    glyph: u16,
    /// Of one em
    pub advance: f32,
}
#[derive(Default)]
struct State {
    files: Option<Vec<PathBuf>>,
    open: Vec<Map>,
    known: HashMap<char, Option<Extra>>,
    searches: u32,
}
/// Finds characters in the fonts of a list of folders.
pub struct Fallback {
    folders: Vec<PathBuf>,
    state: RefCell<State>,
}

/// Plain upright faces first, then by name so every run picks the same one.
fn rank(path: &Path) -> (bool, String) {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let name = name.to_lowercase();
    let styled = [
        "bold", "italic", "light", "black", "thin", "oblique", "mono", "emoji",
    ];
    (styled.iter().any(|s| name.contains(s)), name)
}
fn list(folders: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = vec![];
    let mut todo: Vec<(PathBuf, u8)> = folders.iter().rev().map(|f| (f.clone(), 0)).collect();
    while let Some((dir, depth)) = todo.pop() {
        let mut here = vec![];
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                if depth < 2 {
                    todo.push((path, depth + 1));
                }
            } else if path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "ttf" | "otf" | "ttc"))
                // macOS draws a box for every character with this one.
                && !path.ends_with("LastResort.otf")
            {
                here.push(path);
            }
        }
        here.sort_by_cached_key(|p| rank(p));
        out.extend(here);
        if out.len() >= MAX_FILES {
            break;
        }
    }
    out.truncate(MAX_FILES);
    out
}
fn look(face: &Face, file: usize, c: char) -> Option<Extra> {
    let id = face.glyph_index(c).filter(|id| id.0 != 0)?;
    // Colour emoji have no outline. A box or an empty space would be worse than nothing.
    if !c.is_whitespace() {
        face.outline_glyph(id, &mut Ignore)?;
    }
    Some(Extra {
        file,
        glyph: id.0,
        advance: f32::from(face.glyph_hor_advance(id)?) / f32::from(face.units_per_em()),
    })
}

impl Fallback {
    pub fn new(folders: Vec<PathBuf>) -> Self {
        Self {
            folders,
            state: RefCell::default(),
        }
    }
    /// The font folders of the TV, a Mac and desktop Linux.
    pub fn system() -> Self {
        let folders: &[&str] = if std::env::var_os("CALM_EMBEDDED_FONTS").is_some() {
            &[]
        } else if cfg!(target_os = "macos") {
            &[
                "/System/Library/Fonts",
                "/System/Library/Fonts/Supplemental",
            ]
        } else {
            &["/usr/share/fonts"]
        };
        Self::new(folders.iter().map(PathBuf::from).collect())
    }
    pub fn find(&self, c: char) -> Option<Extra> {
        let state = &mut *self.state.borrow_mut();
        if let Some(known) = state.known.get(&c) {
            return *known;
        }
        let opened = state
            .open
            .iter()
            .enumerate()
            .find_map(|(i, m)| look(&m.face()?, i, c));
        // Letters stay with the faces in use. A sign would look different after a name
        // in another script, so it takes the first face of the list whatever is open.
        let full = state.open.len() >= OPEN || state.searches >= SEARCHES;
        let settled = opened.filter(|_| c.is_alphanumeric() || full);
        let found = settled.or_else(|| {
            if full {
                return None;
            }
            state.searches += 1;
            let files = state.files.get_or_insert_with(|| list(&self.folders));
            let next = state.open.len();
            for path in files.iter() {
                if let Some(i) = state.open.iter().position(|m| m.path == *path) {
                    match state.open[i].face().and_then(|f| look(&f, i, c)) {
                        Some(extra) => return Some(extra),
                        None => continue,
                    }
                }
                let Some(map) = Map::open(path) else { continue };
                if let Some(extra) = map.face().and_then(|f| look(&f, next, c)) {
                    state.open.push(map);
                    return Some(extra);
                }
            }
            None
        });
        if state.known.len() < 4096 {
            state.known.insert(c, found);
        }
        found
    }
    /// The glyph's coverage with its left edge and the height of its top above the baseline.
    pub fn draw(&self, e: Extra, size: f32) -> Option<(GrayImage, i32, i32)> {
        paint(
            &self.state.borrow().open.get(e.file)?.face()?,
            GlyphId(e.glyph),
            size,
        )
    }
    #[cfg(test)]
    fn opened(&self) -> usize {
        self.state.borrow().open.len()
    }
}
/// The coverage of one glyph, its left edge and the height of its top above the baseline.
fn paint(face: &Face, id: GlyphId, size: f32) -> Option<(GrayImage, i32, i32)> {
    let scale = size / f32::from(face.units_per_em());
    let b = face.outline_glyph(id, &mut Ignore)?;
    let left = (f32::from(b.x_min) * scale).floor() as i32 - 1;
    let top = (f32::from(b.y_max) * scale).ceil() as i32 + 1;
    let width = (f32::from(b.x_max) * scale).ceil() as i32 + 1 - left;
    let height = top - (f32::from(b.y_min) * scale).floor() as i32 + 1;
    if !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
        return None;
    }
    let mut pen = Pen {
        cells: vec![0.; (width * height) as usize + 2],
        width: width as usize,
        height: height as usize,
        scale,
        left: left as f32,
        top: top as f32,
        start: (0., 0.),
        at: (0., 0.),
    };
    face.outline_glyph(id, &mut pen)?;
    Some((pen.image(), left, top))
}
/// A large typeface of the TV that is drawn letter by letter. LG's have 14,000 glyphs, and
/// reading all of them takes a C4 nearly a second.
pub struct Mapped(Map);
impl Mapped {
    pub fn open(path: &Path) -> Option<Self> {
        let map = Map::open(path)?;
        map.face()?;
        Some(Self(map))
    }
    fn face(&self) -> Face<'_> {
        self.0.face().expect("read once in open")
    }
    pub fn has(&self, c: char) -> bool {
        self.face().glyph_index(c).is_some_and(|id| id.0 != 0)
    }
    fn at(&self, c: char, size: f32) -> (Face<'_>, GlyphId, f32) {
        let face = self.face();
        let id = face.glyph_index(c).unwrap_or(GlyphId(0));
        let scale = size / f32::from(face.units_per_em());
        (face, id, scale)
    }
    pub fn advance(&self, c: char, size: f32) -> f32 {
        let (face, id, scale) = self.at(c, size);
        f32::from(face.glyph_hor_advance(id).unwrap_or(0)) * scale
    }
    pub fn kern(&self, left: char, c: char, size: f32) -> f32 {
        let (face, right, scale) = self.at(c, size);
        let left = face.glyph_index(left).unwrap_or(GlyphId(0));
        let tables = face.tables().kern.into_iter().flat_map(|k| k.subtables);
        let mut pairs = tables.filter(|t| t.horizontal && !t.has_state_machine);
        let units = pairs.find_map(|t| t.glyphs_kerning(left, right));
        f32::from(units.unwrap_or(0)) * scale
    }
    pub fn draw(&self, c: char, size: f32) -> Option<(GrayImage, i32, i32)> {
        let (face, id, _) = self.at(c, size);
        paint(&face, id, size)
    }
    /// The right edge of its ink.
    pub fn right(&self, c: char, size: f32) -> f32 {
        let (face, id, scale) = self.at(c, size);
        let ink = face.glyph_bounding_box(id);
        ink.map_or(0., |b| (f32::from(b.x_max) * scale).ceil())
    }
    /// How far a line reaches above and below its baseline, and the height of a line.
    pub fn line(&self, size: f32) -> (f32, f32, f32) {
        let face = self.face();
        let scale = size / f32::from(face.units_per_em());
        let (up, down) = (f32::from(face.ascender()), f32::from(face.descender()));
        let gap = f32::from(face.line_gap());
        (up * scale, down * scale, (up - down + gap) * scale)
    }
}

struct Ignore;
impl OutlineBuilder for Ignore {
    fn move_to(&mut self, _: f32, _: f32) {}
    fn line_to(&mut self, _: f32, _: f32) {}
    fn quad_to(&mut self, _: f32, _: f32, _: f32, _: f32) {}
    fn curve_to(&mut self, _: f32, _: f32, _: f32, _: f32, _: f32, _: f32) {}
    fn close(&mut self) {}
}
/// Exact area coverage: each edge adds its signed share to the cells it crosses, and
/// a running sum along the row gives the filled amount.
struct Pen {
    cells: Vec<f32>,
    width: usize,
    height: usize,
    scale: f32,
    left: f32,
    top: f32,
    start: (f32, f32),
    at: (f32, f32),
}
impl Pen {
    fn map(&self, x: f32, y: f32) -> (f32, f32) {
        (x * self.scale - self.left, self.top - y * self.scale)
    }
    fn edge(&mut self, to: (f32, f32)) {
        let from = std::mem::replace(&mut self.at, to);
        if from.1 == to.1 {
            return;
        }
        let (sign, a, b) = if from.1 < to.1 {
            (1., from, to)
        } else {
            (-1., to, from)
        };
        let slope = (b.0 - a.0) / (b.1 - a.1);
        let last = (b.1.ceil() as usize).min(self.height);
        for row in a.1.max(0.) as usize..last {
            let y0 = a.1.max(row as f32);
            let y1 = b.1.min(row as f32 + 1.);
            let dy = y1 - y0;
            if dy <= 0. {
                continue;
            }
            let (xa, xb) = (a.0 + (y0 - a.1) * slope, a.0 + (y1 - a.1) * slope);
            let (x0, x1) = if xa < xb { (xa, xb) } else { (xb, xa) };
            let max = self.width as f32 - 0.001;
            let (x0, x1) = (x0.clamp(0., max), x1.clamp(0., max));
            let area = sign * dy;
            let line = row * self.width;
            let (first, end) = (x0 as usize, x1 as usize);
            // The share of the edge's height that lies left of a column's right side,
            // averaged over that column.
            let mut before = 0.;
            for col in first..=end {
                let filled = if first == end {
                    1. - ((x0 + x1) / 2. - col as f32)
                } else {
                    let (l, r) = (x0.max(col as f32), x1.min(col as f32 + 1.));
                    let share = |x: f32| (x - x0) / (x1 - x0);
                    let (sl, sr) = (share(l), share(r));
                    (sl + sr) / 2. * (r - l) + sr * (col as f32 + 1. - r)
                };
                self.cells[line + col] += area * (filled - before);
                before = filled;
            }
            self.cells[line + end + 1] += area * (1. - before);
        }
    }
    fn image(&self) -> GrayImage {
        let mut out = GrayImage::new(self.width as u32, self.height as u32);
        for (row, line) in out.chunks_exact_mut(self.width).enumerate() {
            let mut sum = 0.;
            for (x, p) in line.iter_mut().enumerate() {
                sum += self.cells[row * self.width + x];
                *p = (sum.abs().min(1.) * 255.).round() as u8;
            }
        }
        out
    }
}
impl OutlineBuilder for Pen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.at = self.map(x, y);
        self.start = self.at;
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let to = self.map(x, y);
        self.edge(to);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (a, b, c) = (self.at, self.map(x1, y1), self.map(x, y));
        for i in 1..=8 {
            let t = i as f32 / 8.;
            let u = 1. - t;
            let mix = |a: f32, b: f32, c: f32| u * u * a + 2. * u * t * b + t * t * c;
            self.edge((mix(a.0, b.0, c.0), mix(a.1, b.1, c.1)));
        }
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (a, b, c, d) = (self.at, self.map(x1, y1), self.map(x2, y2), self.map(x, y));
        for i in 1..=10 {
            let t = i as f32 / 10.;
            let u = 1. - t;
            let mix = |a: f32, b: f32, c: f32, d: f32| {
                u * u * u * a + 3. * u * u * t * b + 3. * u * t * t * c + t * t * t * d
            };
            self.edge((mix(a.0, b.0, c.0, d.0), mix(a.1, b.1, c.1, d.1)));
        }
    }
    fn close(&mut self) {
        self.edge(self.start);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn total(pen: &Pen) -> f32 {
        pen.image().pixels().map(|p| f32::from(p[0]) / 255.).sum()
    }
    fn pen() -> Pen {
        Pen {
            cells: vec![0.; 402],
            width: 20,
            height: 20,
            scale: 1.,
            left: 0.,
            top: 20.,
            start: (0., 0.),
            at: (0., 0.),
        }
    }
    #[test]
    fn coverage_equals_the_area() {
        let mut square = pen();
        square.move_to(2.25, 3.5);
        square.line_to(12.75, 3.5);
        square.line_to(12.75, 9.);
        square.line_to(2.25, 9.);
        square.close();
        assert!((total(&square) - 57.75).abs() < 0.3);
        let mut triangle = pen();
        triangle.move_to(1., 1.);
        triangle.line_to(18., 4.);
        triangle.line_to(6., 17.);
        triangle.close();
        let area = ((17. * 16. - 5. * 3.) / 2.) as f32;
        assert!(
            (total(&triangle) - area).abs() < 0.6,
            "{}",
            total(&triangle)
        );
        // A hole drawn the other way round stays empty.
        let mut ring = pen();
        for (points, _) in [
            ([(2., 2.), (18., 2.), (18., 18.), (2., 18.)], 0),
            ([(6., 6.), (6., 14.), (14., 14.), (14., 6.)], 1),
        ] {
            ring.move_to(points[0].0, points[0].1);
            for p in &points[1..] {
                ring.line_to(p.0, p.1);
            }
            ring.close();
        }
        assert!((total(&ring) - 192.).abs() < 0.3);
        assert_eq!(ring.image().get_pixel(10, 10)[0], 0);
    }
    #[test]
    fn bundled_face_as_a_fallback_stays_bounded() {
        let art = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/art"));
        let f = Fallback::new(vec![art, "/no/such/folder".into()]);
        assert_eq!(f.opened(), 0, "nothing is opened before it is needed");
        let e = f.find('é').unwrap();
        let (image, _, top) = f.draw(e, 40.).unwrap();
        assert!(top > 20 && image.pixels().any(|p| p[0] > 200));
        assert!(e.advance > 0.3 && e.advance < 0.9);
        assert_eq!(f.opened(), 1);
        for c in '\u{f0000}'..'\u{f0100}' {
            assert_eq!(f.find(c), None);
        }
        assert_eq!(f.state.borrow().searches, SEARCHES);
        assert_eq!(f.opened(), 1);
        assert_eq!(f.find('é'), Some(e));
        assert!(Fallback::new(vec![]).find('é').is_none());
    }
    #[test]
    fn a_sign_looks_the_same_after_a_name_in_another_script() {
        let dir = std::env::temp_dir().join(format!("calm-signs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let art = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/art"));
        for (from, to) in [("manrope-500", "a"), ("instrument-serif-400", "b")] {
            std::fs::copy(
                art.join(format!("{from}.ttf")),
                dir.join(format!("{to}.ttf")),
            )
            .unwrap();
        }
        let alone = Fallback::new(vec![dir.clone()]).find('+').unwrap();
        let f = Fallback::new(vec![dir.clone()]);
        // Only the second face has this letter, and both have the sign.
        let letter = f.find('Ș').unwrap();
        let sign = f.find('+').unwrap();
        assert_eq!((sign.glyph, sign.advance), (alone.glyph, alone.advance));
        assert_ne!(sign.file, letter.file);
        // Letters stay with the face in use, and no face is opened twice.
        assert_eq!(f.find('e').unwrap().file, letter.file);
        assert_eq!(f.find('=').unwrap().file, sign.file);
        assert_eq!(f.opened(), 2);
        std::fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn a_font_of_boxes_is_never_used() {
        let dir = std::env::temp_dir().join(format!("calm-boxes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let art = Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/art"));
        let face = list(&[art.into()]).remove(0);
        std::fs::copy(face, dir.join("LastResort.otf")).unwrap();
        assert!(list(std::slice::from_ref(&dir)).is_empty());
        assert_eq!(Fallback::new(vec![dir.clone()]).find('a'), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
