//! QR codes for short texts: byte mode, error correction M, versions 1 to 12
//! (ISO/IEC 18004). Compared module by module with another encoder in tests/qr.rs.

/// Error correction bytes of each block and the number of blocks, by version.
const BLOCKS: [(usize, usize); 12] = [
    (10, 1),
    (16, 1),
    (26, 1),
    (18, 2),
    (24, 2),
    (16, 4),
    (18, 4),
    (22, 4),
    (22, 5),
    (26, 5),
    (30, 5),
    (22, 8),
];

#[derive(Debug, Clone, PartialEq)]
pub struct Code {
    pub side: usize,
    dark: Vec<bool>,
    /// Finders, timing and the like: no data, no mask.
    fixed: Vec<bool>,
}
impl Code {
    pub fn new(text: &str) -> Option<Self> {
        let bytes = text.as_bytes();
        let version = (1..=12).find(|v| {
            let head = if *v < 10 { 12 } else { 20 };
            head + bytes.len() * 8 <= capacity(*v) * 8
        })?;
        let words = with_correction(version, &data(version, bytes));
        let mut blank = Self::blank(version);
        blank.fill(&words);
        let all = (0..8).map(|mask| blank.masked(mask));
        all.min_by_key(Self::penalty)
    }
    pub fn dark(&self, x: usize, y: usize) -> bool {
        self.dark[y * self.side + x]
    }
    /// Which of the eight masks was used, from the code itself.
    pub fn mask(&self) -> u32 {
        let bit = |x| u32::from(self.dark(x, 8));
        ((bit(2) << 2) | (bit(3) << 1) | bit(4)) ^ 0b101
    }
    pub fn is_data(&self, x: usize, y: usize) -> bool {
        !self.fixed[y * self.side + x]
    }
    fn set(&mut self, x: usize, y: usize, dark: bool) {
        self.dark[y * self.side + x] = dark;
        self.fixed[y * self.side + x] = true;
    }
    fn blank(version: usize) -> Self {
        let side = version * 4 + 17;
        let mut c = Self {
            side,
            dark: vec![false; side * side],
            fixed: vec![false; side * side],
        };
        for i in 0..side {
            c.set(6, i, i % 2 == 0);
            c.set(i, 6, i % 2 == 0);
        }
        for (cx, cy) in [(3, 3), (side as i32 - 4, 3), (3, side as i32 - 4)] {
            for (dx, dy) in (-4..=4).flat_map(|y| (-4..=4).map(move |x| (x, y))) {
                let (x, y): (i32, i32) = (cx + dx, cy + dy);
                if x >= 0 && y >= 0 && x < side as i32 && y < side as i32 {
                    let far = i32::max(dx.abs(), dy.abs());
                    c.set(x as usize, y as usize, far != 2 && far != 4);
                }
            }
        }
        let places = alignment(version);
        for &y in &places {
            for &x in &places {
                let corner = |v: usize| v == 6;
                let last = side - 7;
                if (corner(x) && corner(y)) || (corner(x) && y == last) || (x == last && corner(y))
                {
                    continue;
                }
                for (dx, dy) in (0..5_usize).flat_map(|j| (0..5_usize).map(move |i| (i, j))) {
                    let far = dx.abs_diff(2).max(dy.abs_diff(2));
                    c.set(x + dx - 2, y + dy - 2, far != 1);
                }
            }
        }
        c.format(0);
        if version >= 7 {
            let mut rest = version as u32;
            for _ in 0..12 {
                rest = (rest << 1) ^ ((rest >> 11) * 0x1f25);
            }
            let bits = ((version as u32) << 12) | rest;
            for i in 0..18 {
                let (a, b) = (side - 11 + i % 3, i / 3);
                c.set(a, b, (bits >> i) & 1 == 1);
                c.set(b, a, (bits >> i) & 1 == 1);
            }
        }
        c
    }
    /// The level (M is 0) and the mask, twice.
    fn format(&mut self, mask: u32) {
        let mut rest = mask;
        for _ in 0..10 {
            rest = (rest << 1) ^ ((rest >> 9) * 0x537);
        }
        let bits = ((mask << 10) | rest) ^ 0x5412;
        let bit = |i: usize| (bits >> i) & 1 == 1;
        let side = self.side;
        for i in 0..6 {
            self.set(8, i, bit(i));
        }
        self.set(8, 7, bit(6));
        self.set(8, 8, bit(7));
        self.set(7, 8, bit(8));
        for i in 9..15 {
            self.set(14 - i, 8, bit(i));
        }
        for i in 0..8 {
            self.set(side - 1 - i, 8, bit(i));
        }
        for i in 8..15 {
            self.set(8, side - 15 + i, bit(i));
        }
        self.set(8, side - 8, true);
    }
    /// In pairs of columns from the right, up and down in turn.
    fn fill(&mut self, words: &[u8]) {
        let side = self.side;
        let mut i = 0;
        let mut up = true;
        let mut right = side as i32 - 1;
        while right > 0 {
            if right == 6 {
                right = 5;
            }
            for step in 0..side {
                let y = if up { side - 1 - step } else { step };
                for x in [right as usize, right as usize - 1] {
                    if self.is_data(x, y) && i < words.len() * 8 {
                        self.dark[y * side + x] = (words[i / 8] >> (7 - i % 8)) & 1 == 1;
                        i += 1;
                    }
                }
            }
            up = !up;
            right -= 2;
        }
    }
    fn masked(&self, mask: u32) -> Self {
        let mut c = self.clone();
        for y in 0..c.side {
            for x in 0..c.side {
                if c.is_data(x, y) && flips(mask, x, y) {
                    c.dark[y * c.side + x] ^= true;
                }
            }
        }
        c.format(mask);
        c
    }
    /// How hard it is to read. The mask with the least is taken.
    fn penalty(&self) -> usize {
        let n = self.side;
        let mut sum = 0;
        for across in [true, false] {
            let at = |i: usize, j: usize| {
                if across {
                    self.dark(j, i)
                } else {
                    self.dark(i, j)
                }
            };
            for i in 0..n {
                let mut run = 0;
                for j in 0..n {
                    run = if j > 0 && at(i, j) == at(i, j - 1) {
                        run + 1
                    } else {
                        1
                    };
                    sum += match run {
                        5 => 3,
                        6.. => 1,
                        _ => 0,
                    };
                }
                for j in 0..n.saturating_sub(10) {
                    let line: u32 = (0..11).fold(0, |v, k| (v << 1) | u32::from(at(i, j + k)));
                    if line == 0b101_1101_0000 || line == 0b000_0101_1101 {
                        sum += 40;
                    }
                }
            }
        }
        for y in 1..n {
            for x in 1..n {
                let d = self.dark(x, y);
                if d == self.dark(x - 1, y)
                    && d == self.dark(x, y - 1)
                    && d == self.dark(x - 1, y - 1)
                {
                    sum += 3;
                }
            }
        }
        let dark = self.dark.iter().filter(|d| **d).count();
        sum + (dark * 20).abs_diff(n * n * 10) / (n * n) * 10
    }
}
pub fn flips(mask: u32, x: usize, y: usize) -> bool {
    0 == match mask {
        0 => (x + y) % 2,
        1 => y % 2,
        2 => x % 3,
        3 => (x + y) % 3,
        4 => (x / 3 + y / 2) % 2,
        5 => x * y % 2 + x * y % 3,
        6 => (x * y % 2 + x * y % 3) % 2,
        _ => ((x + y) % 2 + x * y % 3) % 2,
    }
}
fn alignment(version: usize) -> Vec<usize> {
    if version == 1 {
        return vec![];
    }
    let count = version / 7 + 2;
    let step = (version * 4 + 4).div_ceil(count * 2 - 2) * 2;
    let side = version * 4 + 17;
    let mut places: Vec<_> = (0..count - 1).map(|i| side - 7 - i * step).collect();
    places.push(6);
    places
}
/// All bytes that fit, data and correction.
fn total(version: usize) -> usize {
    let mut bits = (16 * version + 128) * version + 64;
    if version >= 2 {
        let n = version / 7 + 2;
        bits -= (25 * n - 10) * n - 55;
        if version >= 7 {
            bits -= 36;
        }
    }
    bits / 8
}
fn capacity(version: usize) -> usize {
    let (correction, blocks) = BLOCKS[version - 1];
    total(version) - correction * blocks
}
fn data(version: usize, bytes: &[u8]) -> Vec<u8> {
    let mut bits: Vec<bool> = vec![];
    let mut push =
        |value: usize, n: usize| bits.extend((0..n).rev().map(|i| (value >> i) & 1 == 1));
    push(0b0100, 4);
    push(bytes.len(), if version < 10 { 8 } else { 16 });
    for b in bytes {
        push(usize::from(*b), 8);
    }
    let most = capacity(version) * 8;
    bits.resize(
        (bits.len() + 4).min(most).next_multiple_of(8).min(most),
        false,
    );
    let mut words: Vec<u8> = bits
        .chunks(8)
        .map(|c| c.iter().fold(0, |v, b| (v << 1) | u8::from(*b)))
        .collect();
    for pad in [0xec, 0x11].into_iter().cycle() {
        if words.len() >= capacity(version) {
            break;
        }
        words.push(pad);
    }
    words
}
fn times(a: u8, b: u8) -> u8 {
    let mut out = 0_u8;
    for i in (0..8).rev() {
        out = (out << 1) ^ (if out >> 7 == 1 { 0x1d } else { 0 });
        if (b >> i) & 1 == 1 {
            out ^= a;
        }
    }
    out
}
/// Reed-Solomon bytes for one block.
fn correction(block: &[u8], n: usize) -> Vec<u8> {
    let mut divisor = vec![0; n];
    divisor[n - 1] = 1;
    let mut root = 1;
    for _ in 0..n {
        for j in 0..n {
            divisor[j] = times(divisor[j], root);
            if j + 1 < n {
                divisor[j] ^= divisor[j + 1];
            }
        }
        root = times(root, 2);
    }
    let mut out = vec![0; n];
    for b in block {
        let factor = b ^ out.remove(0);
        out.push(0);
        for (o, d) in out.iter_mut().zip(&divisor) {
            *o ^= times(*d, factor);
        }
    }
    out
}
/// Cut into blocks, correct each and mix them.
fn with_correction(version: usize, words: &[u8]) -> Vec<u8> {
    let (n, blocks) = BLOCKS[version - 1];
    let short = words.len() / blocks;
    let long = words.len() % blocks;
    let mut rest = words;
    let mut parts = vec![];
    for i in 0..blocks {
        let (one, more) = rest.split_at(short + usize::from(i >= blocks - long));
        parts.push((one, correction(one, n)));
        rest = more;
    }
    let mut out = vec![];
    for i in 0..=short {
        out.extend(parts.iter().filter_map(|p| p.0.get(i)));
    }
    for i in 0..n {
        out.extend(parts.iter().map(|p| p.1[i]));
    }
    out
}
