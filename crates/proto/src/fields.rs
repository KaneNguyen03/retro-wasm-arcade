use alloc::vec::Vec;

/// A message as the page hands it to the wasm: JSON flattened by `flatten`
/// in `web/arcade_net.js` into `key=value` lines (`seats.2.name=Lan`; array
/// items by index, `null` left out, a line break in a value turned into a
/// space). A line with no `=` is skipped; a key given twice reads as its
/// last value.
pub struct Fields<'a> {
    lines: Vec<(&'a str, &'a str)>,
}

impl<'a> Fields<'a> {
    #[inline]
    pub fn parse(text: &'a str) -> Fields<'a> {
        Fields { lines: text.lines().filter_map(|l| l.split_once('=')).collect() }
    }

    /// The value of `key` as the page wrote it.
    #[inline]
    pub fn str(&self, key: &str) -> Option<&'a str> {
        self.lines.iter().rev().find(|&&(k, _)| k == key).map(|&(_, v)| v)
    }

    #[inline]
    pub(crate) fn indexed_bytes(&self, prefix: &str, count: usize) -> Option<Vec<u8>> {
        let mut bytes = alloc::vec![None; count];
        for &(key, value) in &self.lines {
            if let Some(index) = key.strip_prefix(prefix) {
                *bytes.get_mut(index.parse::<usize>().ok()?)? = value.parse().ok();
            }
        }
        bytes.into_iter().collect()
    }

    /// How many lines the message has, a key given twice counted twice.
    #[inline]
    pub fn count(&self) -> usize {
        self.lines.len()
    }

    /// The value as a finite number.
    #[inline]
    pub fn num(&self, key: &str) -> Option<f64> {
        self.str(key)?.parse().ok().filter(|v: &f64| v.is_finite())
    }

    /// The number cut toward zero, held to the `i64` range.
    #[inline]
    pub fn int(&self, key: &str) -> Option<i64> {
        self.num(key).map(|v| v as i64)
    }

    /// `true` only for the value `true`.
    #[inline]
    pub fn flag(&self, key: &str) -> bool {
        self.str(key) == Some("true")
    }

    /// A card mask, the 52 bits of a `cards::CardSet`: a whole number below
    /// 2^52, or 0 (no cards) for anything else.
    #[inline]
    pub fn mask(&self, key: &str) -> u64 {
        match self.num(key) {
            Some(v) if v >= 0.0 && v < (1u64 << 52) as f64 && v as u64 as f64 == v => v as u64,
            _ => 0,
        }
    }
}
