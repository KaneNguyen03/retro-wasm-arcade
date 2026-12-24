//! Pictures a game draws from files (`assets/images/`), fetched and decoded
//! by the page (`web/arcade_pics.js`) so that no image decoder is built into
//! the wasm; the pixels come over once and become a texture. A picture that
//! has not come yet, or failed, is `None`: the game draws its code-drawn
//! look for that thing (docs/adr/0014). Native builds (`cargo test`) have
//! none.

use macroquad::prelude::*;
use std::cell::RefCell;

#[cfg(target_arch = "wasm32")]
mod js {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_pics.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_pics_crate_version() -> u32 {
        1
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_pics_load(path: *const u8, len: u32) -> u32;
        pub fn arcade_pics_state(id: u32) -> i32;
        pub fn arcade_pics_size(id: u32) -> u32;
        pub fn arcade_pics_take(id: u32, ptr: *mut u8, cap: u32) -> u32;
    }
}

enum Slot {
    Waiting(u32),
    Done(Option<Texture2D>),
}

/// A fixed set of pictures, numbered by their place in `paths`.
pub struct Pics<const N: usize> {
    paths: [&'static str; N],
    slots: RefCell<Option<[Slot; N]>>,
}

impl<const N: usize> Pics<N> {
    pub const fn new(paths: [&'static str; N]) -> Self {
        Self { paths, slots: RefCell::new(None) }
    }

    /// Starts loading every picture, the first time, and turns those that
    /// have come since into textures. Call it once a frame before drawing.
    pub fn poll(&self) {
        let mut slots = self.slots.borrow_mut();
        let slots = slots.get_or_insert_with(|| self.paths.map(start));
        for slot in slots.iter_mut() {
            if let Slot::Waiting(id) = *slot {
                *slot = arrived(id).unwrap_or(Slot::Waiting(id));
            }
        }
    }

    /// Picture `i`, once it has come.
    pub fn get(&self, i: usize) -> Option<Texture2D> {
        match self.slots.borrow().as_ref().and_then(|s| s.get(i)) {
            Some(Slot::Done(t)) => t.clone(),
            _ => None,
        }
    }
}

fn start(path: &'static str) -> Slot {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: the pointer/length pair describes `path`; copied at once.
    return Slot::Waiting(unsafe { js::arcade_pics_load(path.as_ptr(), path.len() as u32) });
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = path;
        Slot::Done(None)
    }
}

fn arrived(id: u32) -> Option<Slot> {
    #[cfg(target_arch = "wasm32")]
    {
        const SIDE_MOST: u16 = 1024;
        // SAFETY: plain numbers only.
        match unsafe { js::arcade_pics_state(id) } {
            0 => None,
            1 => {
                // SAFETY: plain numbers only.
                let size = unsafe { js::arcade_pics_size(id) };
                let (w, h) = ((size >> 16) as u16, (size & 0xffff) as u16);
                if !(1..=SIDE_MOST).contains(&w) || !(1..=SIDE_MOST).contains(&h) {
                    return Some(Slot::Done(None));
                }
                let mut px = vec![0u8; usize::from(w) * usize::from(h) * 4];
                // SAFETY: `px` holds `px.len()` writable bytes, which the JS side fills at most.
                let n = unsafe { js::arcade_pics_take(id, px.as_mut_ptr(), px.len() as u32) } as usize;
                Some(Slot::Done((n > 0 && n == px.len()).then(|| {
                    let t = Texture2D::from_rgba8(w, h, &px);
                    t.set_filter(FilterMode::Linear);
                    t
                })))
            }
            _ => Some(Slot::Done(None)),
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = id;
        Some(Slot::Done(None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn without_the_page_every_picture_is_missing_so_the_code_drawn_look_stays() {
        let pics = Pics::new(["images/a.webp", "images/b.webp"]);
        assert!(pics.get(0).is_none(), "nothing before the first poll");
        pics.poll();
        pics.poll();
        assert!(pics.get(0).is_none() && pics.get(1).is_none() && pics.get(2).is_none());
    }
}
