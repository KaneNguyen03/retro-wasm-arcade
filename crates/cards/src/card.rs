//! Cards, the deck as a set of bits, and a seeded deal.
//!
//! A card is a number from 0 to 51: `rank * 4 + suit`. Ranks are numbered
//! in Tiến lên order (3 lowest, then 4 ... K, A, and 2 highest) and suits
//! from ♠ (lowest) through ♣, ♦ to ♥ (highest), so comparing two card
//! numbers compares the cards under Tiến lên rules. Games with another
//! order (an ace that counts as one) use [`Rank::face`].

use crate::rng::Rng;
use core::fmt;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Suit {
    Spades,
    Clubs,
    Diamonds,
    Hearts,
}

impl Suit {
    pub const ALL: [Suit; 4] = [Suit::Spades, Suit::Clubs, Suit::Diamonds, Suit::Hearts];

    pub fn index(self) -> u8 {
        self as u8
    }

    pub fn from_index(i: u8) -> Suit {
        Suit::ALL[(i & 3) as usize]
    }

    pub fn is_red(self) -> bool {
        matches!(self, Suit::Diamonds | Suit::Hearts)
    }

    /// One ASCII letter: s, c, d, h.
    pub fn letter(self) -> char {
        ['s', 'c', 'd', 'h'][self as usize]
    }
}

/// A rank, 0 to 12, in Tiến lên order: 0 is a three, 11 an ace, 12 a two.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Rank(pub u8);

impl Rank {
    pub const THREE: Rank = Rank(0);
    pub const ACE: Rank = Rank(11);
    pub const TWO: Rank = Rank(12);

    /// The value printed on the card: 1 for an ace, 2 to 10, 11 to 13 for
    /// J, Q, K.
    pub fn face(self) -> u8 {
        match self.0 {
            11 => 1,
            12 => 2,
            r => r + 3,
        }
    }

    /// The rank in poker order, for Mậu binh: 0 for a two up to 12 for an
    /// ace. (For an ace that counts as one, as in Phỏm, use [`Rank::face`].)
    pub fn ace_high(self) -> u8 {
        (self.0 + 1) % 13
    }

    /// The label printed on the card: "3" ... "10", "J", "Q", "K", "A", "2".
    pub fn label(self) -> &'static str {
        ["3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A", "2"][self.0 as usize % 13]
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Card(pub u8);

impl Card {
    pub fn new(rank: Rank, suit: Suit) -> Card {
        Card(rank.0 * 4 + suit as u8)
    }

    pub fn rank(self) -> Rank {
        Rank(self.0 / 4)
    }

    pub fn suit(self) -> Suit {
        Suit::from_index(self.0 % 4)
    }

    /// Parses "3s", "10h", "Td", "Ac", "2h" (rank, then suit letter);
    /// `None` for anything else.
    pub fn parse(s: &str) -> Option<Card> {
        let mut chars = s.trim().chars();
        let su = chars.next_back()?;
        let r = chars.as_str();
        let rank = match r {
            "A" | "a" => 11,
            "2" => 12,
            "J" | "j" => 8,
            "Q" | "q" => 9,
            "K" | "k" => 10,
            "T" | "t" | "10" => 7,
            _ => match r.as_bytes() {
                &[d @ b'3'..=b'9'] => d - b'3',
                _ => return None,
            },
        };
        let suit = match su {
            's' | 'S' => Suit::Spades,
            'c' | 'C' => Suit::Clubs,
            'd' | 'D' => Suit::Diamonds,
            'h' | 'H' => Suit::Hearts,
            _ => return None,
        };
        Some(Card::new(Rank(rank), suit))
    }
}

impl fmt::Debug for Card {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}{}", self.rank().label(), self.suit().letter())
    }
}

impl fmt::Display for Card {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        fmt::Debug::fmt(self, f)
    }
}

/// A set of cards, one bit per card. Iterates from the lowest card up.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Default, PartialOrd, Ord)]
pub struct CardSet(pub u64);

pub const FULL_DECK: CardSet = CardSet((1u64 << 52) - 1);

impl CardSet {
    pub const EMPTY: CardSet = CardSet(0);

    pub fn of(cards: &[Card]) -> CardSet {
        cards.iter().fold(CardSet::EMPTY, |s, &c| s.with(c))
    }

    /// Parses a space-separated list such as "3s 3c 4h"; `None` on a bad card.
    pub fn parse(s: &str) -> Option<CardSet> {
        let mut set = CardSet::EMPTY;
        for word in s.split_whitespace() {
            set = set.with(Card::parse(word)?);
        }
        Some(set)
    }

    pub fn len(self) -> usize {
        self.0.count_ones() as usize
    }

    pub fn is_empty(self) -> bool {
        self.0 == 0
    }

    pub fn contains(self, c: Card) -> bool {
        self.0 >> c.0 & 1 == 1
    }

    pub fn with(self, c: Card) -> CardSet {
        CardSet(self.0 | 1 << c.0)
    }

    pub fn without(self, c: Card) -> CardSet {
        CardSet(self.0 & !(1 << c.0))
    }

    pub fn union(self, o: CardSet) -> CardSet {
        CardSet(self.0 | o.0)
    }

    pub fn minus(self, o: CardSet) -> CardSet {
        CardSet(self.0 & !o.0)
    }

    pub fn intersect(self, o: CardSet) -> CardSet {
        CardSet(self.0 & o.0)
    }

    pub fn is_subset(self, o: CardSet) -> bool {
        self.0 & !o.0 == 0
    }

    pub fn lowest(self) -> Option<Card> {
        (self.0 != 0).then(|| Card(self.0.trailing_zeros() as u8))
    }

    pub fn highest(self) -> Option<Card> {
        (self.0 != 0).then(|| Card(63 - self.0.leading_zeros() as u8))
    }

    /// The cards of one rank in this set (0 to 4 of them).
    pub fn of_rank(self, r: Rank) -> CardSet {
        CardSet(self.0 & 0xF << (r.0 * 4))
    }

    pub fn count_rank(self, r: Rank) -> usize {
        self.of_rank(r).len()
    }

    pub fn iter(self) -> CardIter {
        CardIter(self.0)
    }
}

impl fmt::Debug for CardSet {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("[")?;
        for (i, c) in self.iter().enumerate() {
            if i > 0 {
                f.write_str(" ")?;
            }
            write!(f, "{c}")?;
        }
        f.write_str("]")
    }
}

pub struct CardIter(u64);

impl Iterator for CardIter {
    type Item = Card;
    fn next(&mut self) -> Option<Card> {
        if self.0 == 0 {
            return None;
        }
        let c = self.0.trailing_zeros() as u8;
        self.0 &= self.0 - 1;
        Some(Card(c))
    }
}

impl IntoIterator for CardSet {
    type Item = Card;
    type IntoIter = CardIter;
    fn into_iter(self) -> CardIter {
        self.iter()
    }
}

/// The 52 cards in a seeded random order.
pub fn shuffled_deck(rng: &mut Rng) -> [Card; 52] {
    let mut deck = [Card(0); 52];
    for (i, c) in deck.iter_mut().enumerate() {
        *c = Card(i as u8);
    }
    rng.shuffle(&mut deck);
    deck
}

/// Deals `players` hands of `each` cards from a seeded shuffle, one card at
/// a time round the table as at a real table.
pub fn deal(rng: &mut Rng, players: usize, each: usize) -> alloc::vec::Vec<CardSet> {
    assert!(players * each <= 52, "not enough cards");
    let deck = shuffled_deck(rng);
    let mut hands = alloc::vec![CardSet::EMPTY; players];
    for (i, &c) in deck.iter().take(players * each).enumerate() {
        hands[i % players] = hands[i % players].with(c);
    }
    hands
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_of_spades_is_lowest_and_two_of_hearts_highest() {
        let low = Card::parse("3s").unwrap();
        let high = Card::parse("2h").unwrap();
        assert_eq!(low, Card(0));
        assert_eq!(high, Card(51));
        assert!(Card::parse("Ah").unwrap() < Card::parse("2s").unwrap());
        assert!(Card::parse("10h").unwrap() < Card::parse("Js").unwrap());
        assert!(Card::parse("5s").unwrap() < Card::parse("5c").unwrap());
        assert!(Card::parse("5c").unwrap() < Card::parse("5d").unwrap());
        assert!(Card::parse("5d").unwrap() < Card::parse("5h").unwrap());
    }

    #[test]
    fn every_card_parses_back_from_its_name() {
        for i in 0..52 {
            let c = Card(i);
            let name = alloc::format!("{c}");
            assert_eq!(Card::parse(&name), Some(c), "{name}");
        }
        assert_eq!(Card::parse("Td"), Card::parse("10d"));
        assert_eq!(Card::parse("1s"), None);
        assert_eq!(Card::parse("3x"), None);
        assert_eq!(Card::parse(""), None);
    }

    #[test]
    fn bad_card_names_parse_to_none_without_a_panic() {
        for bad in ["3♠", "♠", "10♥", "+5s", "05s"] {
            assert_eq!(Card::parse(bad), None, "{bad}");
        }
        assert_eq!(CardSet::parse("3s 4♦"), None);
    }

    #[test]
    fn faces_follow_the_printed_value() {
        assert_eq!(Rank::ACE.face(), 1);
        assert_eq!(Rank::TWO.face(), 2);
        assert_eq!(Rank::THREE.face(), 3);
        assert_eq!(Rank(10).face(), 13);
        assert_eq!((Rank::TWO.ace_high(), Rank::THREE.ace_high(), Rank::ACE.ace_high()), (0, 1, 12));
        assert!(Suit::Hearts.is_red() && Suit::Diamonds.is_red() && !Suit::Spades.is_red());
    }

    #[test]
    fn sets_count_iterate_and_split_by_rank() {
        let s = CardSet::parse("3s 3h 7d 2h").unwrap();
        assert_eq!(s.len(), 4);
        assert_eq!(s.iter().collect::<alloc::vec::Vec<_>>().len(), 4);
        assert_eq!(s.lowest(), Card::parse("3s"));
        assert_eq!(s.highest(), Card::parse("2h"));
        assert_eq!(s.count_rank(Rank::THREE), 2);
        assert_eq!(s.of_rank(Rank::TWO).len(), 1);
        assert!(CardSet::parse("3s 7d").unwrap().is_subset(s));
        assert_eq!(FULL_DECK.len(), 52);
    }

    #[test]
    fn a_seeded_deal_repeats_and_gives_disjoint_full_hands() {
        let a = deal(&mut Rng::new(42), 4, 13);
        let b = deal(&mut Rng::new(42), 4, 13);
        assert_eq!(a, b);
        let c = deal(&mut Rng::new(43), 4, 13);
        assert_ne!(a, c);
        let mut all = CardSet::EMPTY;
        for h in &a {
            assert_eq!(h.len(), 13);
            assert!(h.intersect(all).is_empty());
            all = all.union(*h);
        }
        assert_eq!(all, FULL_DECK);
    }
}
