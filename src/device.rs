//! The browser and the player as the lobby sees them: preferred language,
//! reduced motion, safe-area insets, the nickname, the Back button and
//! vibration ("Rung"), full screen on its side, through the miniquad
//! plugin `web/arcade_device.js`. Native builds (`cargo test`) get English,
//! full motion, no insets and no nickname.

#[cfg(target_arch = "wasm32")]
mod js {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_device.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_device_crate_version() -> u32 {
        9
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_device_lang() -> u32;
        pub fn arcade_device_page_lang(vi: u32);
        pub fn arcade_device_rest(ms: u32);
        pub fn arcade_device_open_page(path: *const u8, path_len: u32);
        pub fn arcade_device_load_failed(text: *const u8, text_len: u32, button: *const u8, button_len: u32);
        pub fn arcade_device_reduced_motion() -> u32;
        pub fn arcade_device_coarse_pointer() -> u32;
        pub fn arcade_device_utc_offset() -> i32;
        pub fn arcade_device_inset(side: u32) -> f32;
        pub fn arcade_device_nickname(ptr: *mut u8, cap: u32) -> u32;
        pub fn arcade_device_edit_nickname();
        pub fn arcade_device_nickname_changes() -> u32;
        pub fn arcade_device_back_presses() -> u32;
        pub fn arcade_device_guard_back(depth: u32);
        pub fn arcade_device_can_vibrate() -> u32;
        pub fn arcade_device_vibrate(on: u32, gap: u32, again: u32);
        pub fn arcade_device_screen(side: u32) -> f32;
        pub fn arcade_device_phone_canvas(side: f32);
        pub fn arcade_device_can_turn() -> u32;
        pub fn arcade_device_turn(on: u32);
    }
}

const VIBRATE_KEY: &str = "ui.vibrate";

thread_local! {
    static PHONE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// The hub says each frame whether the arcade is played on a phone
/// (`hud::phone` for the window and for [`screen`], with a finger), for
/// [`turn`].
pub fn set_phone(on: bool) {
    PHONE.with(|p| p.set(on));
}

/// The device's screen in CSS pixels, width and height, whatever the
/// window's size (a pane of a split screen is narrower); 0 when unknown.
pub fn screen() -> [f32; 2] {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: plain numbers only.
    return [0, 1].map(|side| unsafe { js::arcade_device_screen(side) });
    #[cfg(not(target_arch = "wasm32"))]
    [0.0; 2]
}

/// On a screen whose short side is under `side` CSS pixels, draws at most 2
/// pixels per CSS pixel: a third one costs 2.25 times the pixels to fill.
/// Call it before the window opens, which sizes the canvas.
pub fn phone_canvas(side: f32) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: a plain number.
    unsafe {
        js::arcade_device_phone_canvas(side);
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = side;
}

/// Whether the page can go full screen and lock the screen on its side
/// (Android's browsers; not iOS Safari on a phone).
pub fn can_turn() -> bool {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    return unsafe { js::arcade_device_can_turn() } == 1;
    #[cfg(not(target_arch = "wasm32"))]
    false
}

/// From a tap, on a phone only: asks the page for full screen with the
/// screen locked on its side (`true`), or gives back what it got (`false`).
/// A refusal is ignored: where there is no lock, a game played on its side
/// shows the hub's turn card while the phone is upright.
pub fn turn(on: bool) {
    let asked = !on || PHONE.with(std::cell::Cell::get);
    #[cfg(target_arch = "wasm32")]
    if asked {
        // SAFETY: a plain number.
        unsafe { js::arcade_device_turn(u32::from(on)) }
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = asked;
}

#[cfg(test)]
thread_local! {
    static BUZZED: std::cell::Cell<Option<[u32; 3]>> = const { std::cell::Cell::new(None) };
}

/// Whether the browser can vibrate the phone (Android's browsers can,
/// iOS's cannot).
pub fn can_vibrate() -> bool {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    return unsafe { js::arcade_device_can_vibrate() } == 1;
    #[cfg(not(target_arch = "wasm32"))]
    false
}

/// The "Rung" setting: on unless switched off.
pub fn vibration() -> bool {
    crate::common::store_get(VIBRATE_KEY) != 2
}

/// Switches "Rung" on or off.
pub fn set_vibration(on: bool) {
    crate::common::store_set(VIBRATE_KEY, if on { 1 } else { 2 });
}

/// A short buzz, `[on, gap, again]` in milliseconds (`again` 0 for one),
/// when "Rung" is on and the browser can.
pub fn vibrate(pattern: [u32; 3]) {
    if vibration() {
        #[cfg(test)]
        BUZZED.with(|b| b.set(Some(pattern)));
        #[cfg(target_arch = "wasm32")]
        if can_vibrate() {
            // SAFETY: plain numbers only.
            unsafe { js::arcade_device_vibrate(pattern[0], pattern[1], pattern[2]) }
        }
    }
    #[cfg(not(any(test, target_arch = "wasm32")))]
    let _ = pattern;
}

/// The last buzz asked for since the last call.
#[cfg(test)]
pub fn buzzed() -> Option<[u32; 3]> {
    BUZZED.with(|b| b.take())
}

/// Whether to start in Vietnamese: any of the browser's languages is
/// Vietnamese, its time zone is Vietnam's, or the page came from a room link.
pub fn prefers_vietnamese() -> bool {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    return unsafe { js::arcade_device_lang() } == 1;
    #[cfg(not(target_arch = "wasm32"))]
    false
}

/// Sets the page's `lang` to Vietnamese or English.
pub fn page_lang(vi: bool) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: a number in, nothing back.
    unsafe {
        js::arcade_device_page_lang(vi as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = vi;
}

/// Lets the page go `secs` without another frame, unless the player or the
/// server does something first. Asked anew every frame.
pub fn rest(secs: f32) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: a number in, nothing back.
    unsafe {
        js::arcade_device_rest((secs * 1000.0) as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = secs;
}

/// Leaves for the page at `path`, next to this one, in this page's language.
pub fn open_page(path: &str) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: the pointer/length pair describes `path`, which outlives the
    // call; the JS side only reads those bytes.
    unsafe {
        js::arcade_device_open_page(path.as_ptr(), path.len() as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = path;
}

/// Shows the page's loading error (the card strings could not be fetched):
/// `text`, and a `button` that loads the page again.
pub fn load_failed(text: &str, button: &str) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: the pointer/length pairs describe `text` and `button`, which
    // outlive the call; the JS side only reads those bytes.
    unsafe {
        js::arcade_device_load_failed(text.as_ptr(), text.len() as u32, button.as_ptr(), button.len() as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (text, button);
}

/// Whether the system asks for reduced motion.
pub fn prefers_reduced_motion() -> bool {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: as above.
    return unsafe { js::arcade_device_reduced_motion() } == 1;
    #[cfg(not(target_arch = "wasm32"))]
    false
}

/// The local time in seconds since 1970 (UTC plus the browser's time-zone
/// offset), so that weeks start on the player's Monday.
pub fn local_now() -> f64 {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    let offset = unsafe { js::arcade_device_utc_offset() }.clamp(-14 * 60, 14 * 60);
    #[cfg(not(target_arch = "wasm32"))]
    let offset = 0;
    macroquad::miniquad::date::now() + offset as f64 * 60.0
}

/// Whether the main pointer is a finger (a phone or tablet), so touch hints
/// and the touch pad can show before the first touch.
pub fn coarse_pointer() -> bool {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    return unsafe { js::arcade_device_coarse_pointer() } == 1;
    #[cfg(not(target_arch = "wasm32"))]
    false
}

/// Safe-area insets in CSS pixels: top, right, bottom, left.
pub fn insets() -> [f32; 4] {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: plain numbers only.
    return [0, 1, 2, 3].map(|side| crate::common::clampf(unsafe { js::arcade_device_inset(side) }, 0.0, 80.0));
    #[cfg(not(target_arch = "wasm32"))]
    [0.0; 4]
}

/// The stored nickname, cleaned by the same rule the page applies
/// (`common::clean_nickname`); empty when none was chosen.
pub fn nickname() -> String {
    #[cfg(target_arch = "wasm32")]
    let raw = {
        let mut buf = vec![0u8; 256];
        // SAFETY: the pointer/capacity pair describes `buf`; the JS side
        // writes at most `cap` bytes and returns how many.
        let len = unsafe { js::arcade_device_nickname(buf.as_mut_ptr(), buf.len() as u32) } as usize;
        buf.truncate(len.min(256));
        String::from_utf8(buf).unwrap_or_default()
    };
    #[cfg(not(target_arch = "wasm32"))]
    let raw = String::new();
    crate::common::clean_nickname(&raw)
}

/// Opens the page's nickname sheet (`web/arcade_sheet.js`). The answer
/// arrives later: watch [`nickname_changes`].
pub fn edit_nickname() {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments.
    unsafe {
        js::arcade_device_edit_nickname()
    }
}

/// Goes up by one every time a nickname is stored.
pub fn nickname_changes() -> u32 {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    return unsafe { js::arcade_device_nickname_changes() };
    #[cfg(not(target_arch = "wasm32"))]
    0
}

/// How many times Back (the browser's button, Android's back gesture) has
/// been pressed while `guard_back` held an entry; it goes up by one each time.
pub fn back_presses() -> u32 {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    return unsafe { js::arcade_device_back_presses() };
    #[cfg(not(target_arch = "wasm32"))]
    0
}

/// How many Back presses should come to the arcade (a run: 2, pause then
/// lobby; a pause sheet, results card or the settings sheet: 1) rather than
/// leave the page; 0 when none. Called every frame. From the page's first
/// tap or key on (none before it, so a run opened from a link has none until
/// its first input), the page pushes history entries up to `depth` but never
/// re-adds one a Back has used unless more are asked for (only after a tap:
/// starting a run, Resume), because Chrome
/// lets Back skip entries pushed without a user gesture. With 0 it removes
/// its entries, so the page's history is as it was once the player is back
/// in the lobby.
pub fn guard_back(depth: u32) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: a plain number.
    unsafe {
        js::arcade_device_guard_back(depth)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = depth;
}
