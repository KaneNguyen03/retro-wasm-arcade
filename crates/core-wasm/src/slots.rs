/// Games held in the module, each addressed by its place in the list; a freed
/// place is used again.
pub struct Slots<T>(Vec<Option<T>>);

impl<T> Slots<T> {
    pub const fn new() -> Self {
        Self(Vec::new())
    }

    pub fn put(&mut self, x: T) -> i32 {
        let i = self.0.iter().position(Option::is_none).unwrap_or(self.0.len());
        if i == self.0.len() {
            self.0.push(None);
        }
        self.0[i] = Some(x);
        i as i32
    }

    pub fn get(&mut self, h: u32) -> Option<&mut T> {
        self.0.get_mut(h as usize)?.as_mut()
    }

    pub fn free(&mut self, h: u32) {
        if let Some(x) = self.0.get_mut(h as usize) {
            *x = None;
        }
    }
}
