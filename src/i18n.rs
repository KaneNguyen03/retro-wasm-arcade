//! Every string the arcade shows, in English and Vietnamese.
//!
//! `tr(S::Play)` gives the string in the current language. The language
//! starts from the player's choice in settings (`ui.lang` in localStorage:
//! 1 English, 2 Vietnamese), or else from the browser (`device`); the page's
//! `lang` follows it.
//!
//! The hub's and the arcade games' strings are compiled into the table
//! below. The card screens' strings (the `@cards` keys) are fetched at start
//! with the font, from `assets/i18n/cards.en.json` and `cards.vi.json`: one
//! flat object each, `"Key": "text"` per line in the order of the keys, with
//! no escape but `\n`, which starts a shorter form of a label
//! (`kit::label`). A test checks both files against the keys.
//!
//! Game titles stay as they are in both languages (they are names). The
//! games' status, banners, popups and end reasons are in the table too
//! (the "Inside the games" block), with `{}` filled by `fill`.
//!
//! Strings may only use characters the font can draw
//! (`common::drawable`): printable ASCII and Vietnamese letters. A test
//! checks every entry.

use crate::common::{store_get, store_set};
use std::cell::Cell;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lang {
    En,
    Vi,
}

const LANG_KEY: &str = "ui.lang";

thread_local! {
    static LANG: Cell<Lang> = const { Cell::new(Lang::En) };
    static CARDS: Cell<[&'static [&'static str]; 2]> = Cell::new(first_cards());
}

/// Picks the language at start: the stored choice, else the browser's.
pub fn init() {
    let lang = match store_get(LANG_KEY) {
        1 => Lang::En,
        2 => Lang::Vi,
        _ if crate::device::prefers_vietnamese() => Lang::Vi,
        _ => Lang::En,
    };
    LANG.with(|l| l.set(lang));
    crate::device::page_lang(lang == Lang::Vi);
}

pub fn lang() -> Lang {
    LANG.with(|l| l.get())
}

/// Switches language and remembers the choice.
pub fn set_lang(lang: Lang) {
    LANG.with(|l| l.set(lang));
    store_set(LANG_KEY, if lang == Lang::En { 1 } else { 2 });
    crate::device::page_lang(lang == Lang::Vi);
}

/// The card screens' strings files, English then Vietnamese, served next to
/// the page (`web/index.html` copies `assets/i18n/` to `i18n/`).
pub const CARD_FILES: [&str; 2] = ["i18n/cards.en.json", "i18n/cards.vi.json"];

/// Takes `CARD_FILES` as fetched (`common::load_files`), before the first
/// frame; false when either is missing, is not a whole strings file or lacks
/// a key.
pub fn set_cards(files: [Option<Vec<u8>>; 2]) -> bool {
    let mut got: [&'static [&'static str]; 2] = [&[], &[]];
    for (slot, bytes) in got.iter_mut().zip(files) {
        let Some(strings) = bytes.and_then(|b| String::from_utf8(b).ok()).and_then(|t| parse_cards(t.leak())) else { return false };
        *slot = strings;
    }
    CARDS.with(|c| c.set(got));
    true
}

fn parse_cards(text: &'static str) -> Option<&'static [&'static str]> {
    if !text.trim().ends_with('}') {
        return None;
    }
    let mut out = vec![""; CARD_KEYS.len()];
    let mut quoted = text.split('"').skip(1).step_by(2);
    while let (Some(key), Some(value)) = (quoted.next(), quoted.next()) {
        if let Some(i) = CARD_KEYS.iter().position(|&k| k == key) {
            out[i] = if value.contains('\\') { value.replace("\\n", "\n").leak() } else { value };
        }
    }
    out.iter().all(|s| !s.is_empty()).then(|| &*out.leak())
}

#[cfg(not(test))]
fn first_cards() -> [&'static [&'static str]; 2] {
    [&[], &[]]
}

#[cfg(test)]
fn first_cards() -> [&'static [&'static str]; 2] {
    CARD_FILES.map(|f| parse_cards(tests::card_file(f).leak()).expect(f))
}

macro_rules! strings {
    ($($key:ident => $en:expr, $vi:expr;)* @cards $($card:ident)*) => {
        /// A UI string; see `tr`.
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        #[allow(dead_code)]
        pub enum S { $($key,)* $($card),* }
        /// English and Vietnamese, in the order of `S`.
        const TABLE: &[[&str; 2]] = &[$([$en, $vi]),*];
        const CARD_KEYS: &[&str] = &[$(stringify!($card)),*];
        #[cfg(test)]
        const KEYS: &[S] = &[$(S::$key),*];
    };
}

strings! {
    // Navigation
    Games => "Games", "Trò chơi";
    Ranking => "Ranking", "Xếp hạng";
    Profile => "Profile", "Hồ sơ";

    // Top bar and lobby
    Player => "Player", "Người chơi";
    Pts => "pts", "điểm";
    HandPts => "Weekly pts +{}", "Điểm tuần +{}";
    Featured => "Featured", "Nổi bật";
    Play => "Play", "Chơi";
    MoreGames => "More games", "Trò chơi khác";
    CardsHead => "Play cards with friends", "Đánh bài cùng bạn";
    CardsRoom => "Private room with friends", "Tạo phòng riêng với bạn bè";
    CardsRoomShort => "Private room", "Tạo phòng riêng";
    CardsPick => "Which game?", "Chơi trò nào?";
    CardsTlMeta => "2–4 players", "2–4 người";
    CardsTlMeta2 => "bots or friends", "máy hoặc bạn";
    CardsPkMeta => "2–6 players", "2–6 người";
    CardsPkMeta2 => "practice chips", "chip tập";
    Record => "Best", "Kỷ lục";
    New => "New", "Mới";
    LineHookMiner => "Reel in gems before time runs out", "Kéo đá quý lên trước khi hết giờ";
    LineLinkTiles => "Link pairs, two turns at most", "Nối cặp ô, rẽ tối đa hai lần";
    LineStarFlock => "Slide your glider, clear every flock", "Lướt tàu, hạ sạch từng đàn";
    LineTienLen => "Play out all your cards first", "Đánh hết bài trước là thắng";
    LinePoker => "Texas Hold'em with practice chips", "Texas Hold'em, chơi bằng chip tập";
    LineQuays => "Build up a shore or own four beaches", "Xây trọn một dãy hoặc mua đủ bốn bãi biển";
    LineBombFactory => "Outlast your rivals on the beach", "Trụ lại sau cùng trên bãi biển";
    LineSolitaire => "Build four suits from ace to king", "Xếp bốn chất từ át đến K";
    LineXiDach => "Twenty-one against the dealer, practice chips", "Xì dách với nhà cái, chơi bằng chip tập";
    QLocal => "Same device", "Chơi chung máy";
    QStart => "Play here", "Chơi ngay";
    QPeople => "Players", "Người";
    QBots => "Bots", "Máy";
    QBot => "Bot", "Máy";
    QHelp => "How to play", "Cách chơi";
    QMore => "More rules", "Luật khác";
    QBasics => "Basics", "Cơ bản";
    QSpecial => "Around the bay", "Quanh vịnh";
    QOrder => "A new player starts each round.", "Mỗi vòng đổi người đi đầu.";
    QLive => "Room clock keeps running", "Đồng hồ phòng vẫn chạy";
    QAsk => "Settle or keep playing?", "Chốt sổ hay chơi tiếp?";
    QKeepPlaying => "Keep playing", "Chơi tiếp";
    QConfirm => "End by wealth", "Chốt theo tài sản";
    QClose => "Got it", "Đã hiểu";
    QPrivate => "Private online room", "Phòng riêng online";
    QUnavailable => "Online play unavailable", "Chưa kết nối máy chủ";
    QCreate => "Create room", "Tạo phòng";
    QCode => "Enter code", "Nhập mã";
    QRoomCode => "Room code", "Mã phòng";
    QStartsIn => "Starts in", "Bắt đầu sau";
    QNextIn => "Next game in", "Ván sau bắt đầu trong";
    QGoal => "Own 4 beaches or build a full side", "Sở hữu 4 bãi biển hoặc xây trọn một dãy";
    QRound => "Round", "Vòng";
    QSeat => "P", "P";
    QScore => "P1 score", "Điểm P1";
    QCash => "Cash", "Tiền mặt";
    QWorth => "Wealth", "Tài sản";
    QAssets => "Property ledger", "Sổ tài sản";
    QRoll => "Roll dice", "Gieo xúc xắc";
    QOrigin => "Start", "Xuất phát";
    QAirport => "Airport", "Sân bay";
    QIsle => "Castaway isle", "Đảo hoang";
    QBeach => "Beach", "Bãi biển";
    QBare => "Land", "Đất";
    QOpen => "Land for sale", "Đất trống";
    QFair => "Festival", "Lễ hội";
    QChance => "Fortune", "Cơ hội";
    QTax => "Tax", "Thuế";
    QBuy => "Buy land", "Mua đất";
    QBuyBeach => "Buy beach", "Mua biển";
    QDevelop => "Build", "Xây nhà";
    QUpgrade => "Upgrade", "Nâng cấp";
    QHotel => "Hotel", "Khách sạn";
    QHouse => "House", "Nhà";
    QPass => "Pass", "Bỏ qua";
    QKeep => "Keep", "Giữ";
    QSell => "Sell", "Bán";
    QRent => "Rent", "Tiền thuê";
    QPay => "Pay", "Thanh toán";
    QCollect => "Collect", "Nhận tiền";
    QSalary => "Lap bonus", "Qua Xuất phát";
    QMax => "Highest level", "Đã xây tối đa";
    QNoBuild => "Beaches have no houses", "Biển không xây nhà";
    QLapFirst => "House 3 unlocks on foot past Start", "Đi bộ qua Xuất phát để mở nhà 3";
    QShort => "Not enough cash", "Không đủ tiền mặt";
    QShortBuy => "Not enough cash to take over", "Không đủ tiền mua lại";
    QSold => "Auto-sale", "Tự bán";
    QGift => "Prize draw", "Trúng thưởng";
    QDividend => "Dividends", "Cổ tức";
    QRepair => "Maintenance", "Phí bảo trì";
    QCashback => "City grant", "Trợ cấp đô thị";
    QBill => "Travel expenses", "Chi phí du lịch";
    QWindfall => "Grand prize", "Giải đặc biệt";
    QFly => "Fly", "Bay";
    QFlyHere => "Fly here", "Bay tới";
    QHostHere => "Host here", "Tổ chức";
    QTakeover => "Take over", "Mua lại";
    QFerry => "Ferry", "Đi phà";
    QHostOn => "Festival at", "Lễ hội tại";
    QFlyTo => "Next turn, fly to", "Lượt sau bay tới";
    QStranded => "Stranded: roll doubles to leave", "Mắc kẹt: gieo đôi để rời đảo";
    QFreeIsle => "Free to leave next turn", "Lượt sau được rời đảo";
    QNoLots => "Own a lot to host a festival", "Cần có đất để tổ chức lễ hội";
    QNoFlight => "No flight you can afford", "Không đủ tiền đặt chuyến bay";
    QLuckOrFly => "Take your luck or book a flight", "Nhận vận may hoặc đặt vé bay";
    QSafe => "Hotel, safe from takeover", "Khách sạn, không thể mua lại";
    QLineWin => "Whole side", "Trọn một dãy";
    QBeachWin => "4 beaches", "4 bãi biển";
    QSide => "Side", "Dãy";
    QSands => "Sea", "Biển";
    QRentShort => "Rent", "Thuê";
    QPaysTo => "to", "trả";
    QSettleAt => "Settle after round 1 and 20 minutes", "Qua vòng 1 và đủ 20 phút có thể chốt";
    QSettleNow => "Most wealth wins, including property", "Ai có tổng tài sản cao nhất sẽ thắng";
    QSettle => "Review settlement", "Xem trước chốt sổ";
    QRoomTime => "At 20 minutes, most wealth wins", "Hết 20 phút, giàu nhất thắng";
    QYourTurn => "Your turn", "Đến lượt bạn";
    QBack => "Back", "Quay lại";
    QFinish => "See arcade score", "Xem điểm arcade";
    QFirst => "Winner", "Thắng cuộc";
    QTie => "Tied", "Đồng hạng";
    QGuide1 => "Roll two dice. Passing Start pays {}.", "Gieo 2 xúc xắc. Qua Xuất phát nhận {}.";
    QGuide2 => "Buy land alone, or with house 1 or 2.", "Mua riêng đất, hoặc kèm nhà 1 hay nhà 2.";
    QGuide3 => "Walk past Start for house 3, then a hotel.", "Đi bộ qua Xuất phát để mở nhà 3.";
    QGuide4 => "Pay rent or take over. Hotels are safe.", "Trả thuê hoặc mua lại, trừ khách sạn.";
    QGuide5 => "Sell for 75%. A full colour doubles rent.", "Bán lấy 75%. Đủ nhóm màu: thuê gấp đôi.";
    QGuide6 => "Beaches: no houses. Rent grows with each.", "Biển không xây nhà. Nhiều biển, thuê cao.";
    QGuide7 => "The castaway isle holds you, not for sale.", "Đảo hoang giữ chân bạn, không mua được.";
    QGuide8 => "Festival: lift a rent or build by a beach.", "Lễ hội: tăng thuê, hoặc xây ở dãy có biển.";
    QGuide9 => "Own 4 beaches or complete a side.", "Thắng khi đủ 4 bãi biển hoặc trọn 1 dãy.";
    QGuide10 => "Own its beach. Build in every city.", "Một dãy cần bãi biển và nhà ở mỗi ô đất.";
    QGuide11 => "Airport, Fortune: book the next flight.", "Sân bay, Cơ hội: đặt vé bay lượt sau.";
    QGuide12 => "Flying: no Start pay, rivals charge rent.", "Bay: không có lương, vẫn trả thuê đối thủ.";
    QCrew => "Harbour crew to", "Thuyền thợ tới";
    QMapCodes => "- HU HA DL - HN SP HL - BA - MN - PB KB TK - LY PR NC - PS RM ML - LM RI CS - MI - BO", "- HU HA ĐL - HN SP HL - BA - MN - VN KB TK - LY PR NC - PS RM ML - LM RI CS - MI - BO";
    QTapLot => "Tap a lot to check its price", "Chạm vào đất để xem giá";
    QHue => "Hue", "Huế";
    QHoiAn => "Hoi An", "Hội An";
    QDaLat => "Da Lat", "Đà Lạt";
    QHaNoi => "Ha Noi", "Hà Nội";
    QSaPa => "Sa Pa", "Sa Pa";
    QHaLong => "Ha Long", "Hạ Long";
    QBali => "Bali", "Bali";
    QManila => "Manila", "Manila";
    QCoast => "Pearl Bay", "Vịnh Ngọc";
    QKobe => "Kobe", "Kobe";
    QTokyo => "Tokyo", "Tokyo";
    QLyon => "Lyon", "Lyon";
    QParis => "Paris", "Paris";
    QNice => "Nice", "Nice";
    QPisa => "Pisa", "Pisa";
    QRome => "Rome", "Rome";
    QMilan => "Milan", "Milan";
    QLima => "Lima", "Lima";
    QRio => "Rio", "Rio";
    QCusco => "Cusco", "Cusco";
    QMiami => "Miami", "Miami";
    QBoston => "Boston", "Boston";
    QBriefShare => "Link", "Mời";
    QInvite => "Share code", "Mời bạn";
    QWaiting => "Waiting for the host", "Chờ chủ phòng";
    QJoin => "Joining room…", "Đang vào phòng…";
    QRecover => "Reconnecting…", "Đang kết nối lại…";
    QBadCode => "Enter an 8-character room code.", "Mã phòng gồm 8 ký tự.";
    QBadState => "Room unavailable. Try again.", "Không mở được phòng. Hãy thử lại.";
    QAdd => "Add bot", "Thêm máy";
    QRemove => "Remove bot", "Bớt máy";
    QNeed => "Invite a friend or add a bot", "Mời bạn hoặc thêm máy";
    QBegin => "Start game", "Bắt đầu";
    QEmpty => "Open seat", "Ghế trống";
    QExit => "Leave room", "Rời phòng";
    QHost => "Host", "Chủ phòng";
    QReady => "Ready", "Sẵn sàng";
    QNext => "Joining next game", "Vào từ ván sau";
    QSetup => "Room settings", "Xếp ghế";
    QAborted => "Game interrupted", "Ván bị gián đoạn";
    QAway => "Away", "Vắng mặt";
    QEnded => "Waiting for others", "Chờ người khác";
    QSending => "Sending…", "Đang gửi…";
    ComingSoon => "COMING SOON", "SẮP RA MẮT";
    HintKeys => "Click a card or press 1-9", "Nhấn vào thẻ hoặc phím 1-9";

    // Ranking (no backend yet)
    RankTitle => "Weekly ranking", "Bảng xếp hạng tuần";
    RankLine => "Climb the board with points from every game.", "Leo hạng bằng điểm từ mọi trò chơi.";
    RankResets => "Resets every Monday", "Làm mới mỗi thứ Hai";
    You => "You", "Bạn";
    ThisWeek => "This week", "Tuần này";

    // Honesty about local points, wherever points are shown
    LocalPoints => "Points are saved on this device only.", "Điểm chỉ được lưu trên máy này.";
    LocalReset => "They may reset when online accounts arrive.", "Có thể bị đặt lại khi có tài khoản trực tuyến.";
    OnDevice => "on this device", "trên máy này";

    // Profile
    Edit => "Edit", "Sửa";
    Points => "Points", "Điểm";
    Runs => "Runs", "Lượt chơi";
    NextRank => "Next rank", "Hạng tiếp theo";
    TopRank => "Top rank reached", "Đã đạt hạng cao nhất";
    BestScores => "Best scores", "Kỷ lục từng trò";
    Plays => "plays", "lượt";
    NotPlayed => "Not played yet", "Chưa chơi";
    TierSpark => "Spark", "Tia Lửa";
    TierPulse => "Pulse", "Nhịp Sáng";
    TierNeon => "Neon", "Neon";
    TierNova => "Nova", "Tân Tinh";
    TierQuasar => "Quasar", "Chuẩn Tinh";

    // Settings
    Settings => "Settings", "Cài đặt";
    Sound => "Sound effects", "Hiệu ứng âm thanh";
    Music => "Music", "Nhạc nền";
    Vibrate => "Vibration", "Rung";
    Motion => "Reduce motion", "Giảm chuyển động";
    Language => "Language", "Ngôn ngữ";
    MusicNeedsSound => "Needs sound effects on", "Cần bật hiệu ứng âm thanh";
    NoVibrate => "Not on this device", "Máy này không rung được";
    English => "English", "English";
    Vietnamese => "Tiếng Việt", "Tiếng Việt";

    // Online: the server ledger, the live board, the account (src/online.rs)
    Live => "LIVE", "TRỰC TIẾP";
    Loading => "LOADING", "ĐANG TẢI";
    OfflineChip => "OFFLINE", "NGOẠI TUYẾN";
    RankOffline => "The arcade server cannot be reached right now.", "Hiện chưa kết nối được máy chủ trò chơi.";
    RankOfflineLocal => "Points are kept on this device until it is back.", "Điểm được giữ trên máy này cho đến khi có kết nối.";
    NotRanked => "Not ranked yet: finish a run that scores", "Chưa có hạng: hãy ghi điểm một lượt";
    RankEarlier => "Rank from earlier", "Thứ hạng trước đó";
    RankLater => "Rank shown again later", "Thứ hạng sẽ hiện lại sau";
    OnlinePoints => "Points are saved to your online account.", "Điểm được lưu vào tài khoản trực tuyến.";
    GoogleLinked => "Signed in with Google: points on every device.", "Đã đăng nhập Google: điểm trên mọi thiết bị.";
    RecoveryHint => "The recovery code moves this account to another device.", "Mã khôi phục chuyển tài khoản sang thiết bị khác.";
    CopyCode => "SHOW CODE", "XEM MÃ";
    UseCode => "ENTER CODE", "NHẬP MÃ";
    GoogleSignIn => "SIGN IN WITH GOOGLE", "ĐĂNG NHẬP BẰNG GOOGLE";
    SignOut => "SIGN OUT", "ĐĂNG XUẤT";
    InAppHint => "Zalo and Facebook browsers block Google: use the code.", "Trình duyệt Zalo, Facebook chặn Google: hãy dùng mã.";

    // In a game
    Paused => "Paused", "Tạm dừng";
    Resume => "Resume", "Tiếp tục";
    Lobby => "Back to lobby", "Về sảnh";
    PlayAgain => "Play again", "Chơi lại";
    Won => "You win", "Bạn thắng";
    Lost => "Game over", "Kết thúc";
    NewBest => "New best", "Kỷ lục mới";
    Saving => "Saving…", "Đang lưu…";
    NotSaved => "Not saved", "Chưa lưu được";
    LoadFailed => "The game did not load. Check your connection and try again.", "Không tải được trò chơi. Kiểm tra mạng rồi thử lại.";
    LoadRetry => "Try again", "Thử lại";
    KeysAgain => "Space: play again", "Space: chơi lại";
    SheetSound => "Sound", "Âm thanh";
    SheetMusic => "Music", "Nhạc";
    RankEmpty => "Play any game to earn points.", "Chơi bất kỳ trò nào để nhận điểm.";
    RankOpens => "The board opens with online accounts.", "Bảng mở khi có tài khoản trực tuyến.";

    // Inside the games: status, banners, popups, the pad button. `{}` is
    // filled in order by `fill`.
    Level => "Level", "Màn";
    Flock => "Flock", "Đàn";
    Lives => "Lives", "Mạng";
    Time => "Time", "Giờ";
    Goal => "Goal", "Mục tiêu";
    PairsLeft => "Pairs left", "Cặp còn";
    BombRivals => "Rivals", "Đối thủ";
    BombCrab => "Crab", "Cua";
    BombWhale => "Whale", "Cá voi";
    BombTurtle => "Turtle", "Rùa";
    BombDuck => "Duck", "Vịt";
    Gun => "Gun", "Súng";
    Fire => "Fire", "Bắn";
    TimeUp => "Time's up", "Hết giờ";
    GoalLine => "Have {} points at time-up", "Đạt {} điểm trước khi hết giờ";
    GliderLost => "Glider lost", "Mất tàu";
    BoardCleared => "Board cleared", "Xong bàn";
    Reshuffled => "No moves left: reshuffled", "Hết nước đi: xáo lại";
    FlockCleared => "Flock cleared +{}", "Xong đàn +{}";
    Combo => "Combo x{}", "Chuỗi x{}";
    GunUp => "Gun up", "Nâng súng";

    // Why a run ended, under the results headline.
    WhyTimeUp => "{} of {} points", "{} / {} điểm";
    WhyPairsLeft => "{} pairs left", "Còn {} cặp";
    WhyBoardCleared => "{}s to spare", "Còn dư {} giây";
    WhyGliderLost => "On flock {}", "Ở đàn {}";
    WhyBombFactory => "{} of {} rivals knocked out", "Hạ {} trên {} đối thủ";
    BombEasy => "Easy rivals", "Đối thủ mức dễ";
    BombNormal => "Normal rivals", "Đối thủ mức vừa";
    BombOvertime => "Rising tide", "Triều lên";
    BombShutdown => "The tide comes in from the edge", "Nước tràn dần từ ngoài vào";
    BombOwnCanister => "Caught in your own splash", "Dính nước của chính mình";
    BombBeamed => "Caught in a rival's splash", "Dính nước của đối thủ";
    BombDarkFloor => "Swept away by the tide", "Bị nước cuốn trôi";
    BombTimeUp => "Time's up: {} of {} rivals still standing", "Hết giờ: còn {} trên {} đối thủ trụ lại";
    BombCanister => "Water balloon", "Bóng nước";
    BombLevel => "Level", "Mức";
    BombSession => "Wins this session", "Thắng trong phiên";
    BombRotate => "Turn the phone sideways for a bigger beach", "Xoay ngang điện thoại để bãi biển rộng hơn";
    BombShared => "Shared 1st place", "Đồng hạng nhất";
    BombSecond => "2nd place", "Hạng nhì";
    BombThird => "3rd place", "Hạng ba";
    BombFourth => "4th place", "Hạng tư";
    BombPlace1 => "1st", "Nhất";
    BombPlace2 => "2nd", "Nhì";
    BombPlace3 => "3rd", "Ba";
    BombPlace4 => "4th", "Tư";

    @cards
    PkPeekHint AutoFlip PkAllIn PkPreCheckFold PkPreCallAny PkCapReached PkNextHand PkHandNo PkWaitOthers PkStartsIn
    PkHigh PkPair PkTwoPair PkTrips PkStraight PkFlush PkFullHouse PkQuads PkStraightFlush TlSort
    TableFelt FeltGreen FeltBlue FourColour BarRoom SheetBack SheetLeave
    SheetLive LeaveAsk LeaveBody LeaveStay LeaveGo SeatKept TlSummary TlLeftAfter TlPlay TlPass TlHint TlPassed
    TlYourLead TlStartLow TlThinking TlNotCombo TlNoBeat TlNothingBeats TlKeepCards TlPickFirst TlCantPass TlWait
    TlChop TlInstant AutoFinish TlFirst TlSecond TlThird TlFourth TlEasy TlNormal TlHard TlRanking
    TlRoomBeginner TlRoomStandard TlRoomMasters LbPick LbTlTagline LbPkLine LbPkPractice LbPkPracticeLine LbQuick
    LbQuickLine LbFriends LbFriendsBody LbFriendsBots LbOffline LbCreate LbCode LbBack LbPractice LbNoCoins LbLast
    LbBots LbEasy LbNormal LbHard LbReward PkFold PkCheck PkCall PkRaise PkPot PkPreflop PkFlop PkTurn PkRiver
    PkYourTurn PkFolded PkWhyWin PkWhyLoss PkHalf PkPotSize PkMax TlOnlineTitle TlOnlineNote TlQuickJoin
    TlCreateRoom TlJoinCode TlBack TlCancel TlConnecting TlReconnecting TlRoomCode TlShare TlStart TlLeave TlAgain
    TlWaitingHost TlStartsIn TlNextHand TlEmptySeat TlBotTag TlAwayTag TlOfflineTag TlHostTag TlReadyTag TlGuest
    TlNextSeat TlYouWon TlHandOver TlAborted TlCoins TlPracticeTable TlStakeThisHand TlNoStake TlPublicTable
    TlPrivateRoom TlShareHint TlErrUnknownRoom TlErrFull TlErrBusy TlErrTableBusy TlErrUnreachable TlErrSeatLost
    TlErrReplaced TlErrOther TlReactNice TlReactHurry TlReactGg TlReactOops TlPlayedForYou TlRemove TlAddBot
    TlNeedTwo TlPointsPerUnit TlPointsShort PkStartChips PkBlinds TlSetupHint TlSitDown TlErrNoName TlErrRemoved
    TlErrTooManyTables TlErrTooManyRooms TlErrWrongGame TlErrClosed TlErrTooFast TlErrTablesFull TlErrDailyHands TlErrGuestShare
    ChatTitle ChatSend ChatTurnOff ChatTurnOn ChatIsOff ChatNothingYet ChatSlow ChatTooLong ChatEmpty ChatEmoji
    ChatNotSeated ChatMute ChatUnmute ChatHostNow FunTitle FunTurnOff FunTurnOn FunIsOff FunThrowAt FunLost FunHurry FunEasy
    FunIsThatAll FunLucky FunWatch FunTomato FunEgg FunSlipper FunBalloon FunFlower FunHeart FunBomb TlRules TlSetup
    TlRulesTitle TlRuleSpade TlRuleCong TlRuleBombs TlRuleNoTwo TlRuleColour TlRulePay TlPayPlace TlPayAll
    TlPayCards TlOn TlOff TlRulesHostHint TlRulesSeeHint TlClose TlPlaces TlChopsCol TlLeftovers TlTotal TlCongTag
    TlStuckTag TlSpadeDouble TlSpadeShort TlFast TlSession TlUnits TlNoTwoFinish TlHoldCombos TlBombHint
    TlPayLocked PkTimesBlind TlSingle TlRun TlPairsRun TlSpade TlClub TlDiamond TlHeart TlTurnMust TlTurnBeat
    TlTurnPassed TlTurnOut TlMustBeat TlCantBeat TlPlayCombo TlPlace1 TlPlace2 TlPlace3 TlPlace4 TlHintOf
    DragMode DragArrange DragSelect SolName SolLine SolNewDeal SolWhyWon SolWhyStuck SolWhyCap SolWhyDealt SolHint SolUndo
    SolDealAgain SolNoMove SolSessionBest XdName XdDeal XdHit XdStand XdNext XdLine
    XdDealer XdPoints XdBust XdFive XdAceTen XdTwoAces XdWon XdTie XdLost XdNeed XdWhy XdWhyBroke XdIntro XdAceOne XdHands
    XdDealerBust XdDealerAceTen XdDealerTwoAces XdDealerFive XdRunWon XdRunLost XdRunEven
    BfNotOpen BfPlaying BfOutOfStep BfVoid BfRoundLost BfLive
    BfDailyLimit BfIdle BfRoomGone BfFull BfBusy BfClosed BfOtherTab BfSignedOut BfSeatClosed BfNoRounds BfBadCode BfTooMany BfLeftRoom BfNoName BfDropped BfLeave BfLeaveAsk BfLeaveBody BfReconnecting BfPlayers BfResult BfNewHost BfHostTag BfNeedTwo
}

/// An amount as the card screens write it: thousands grouped the current
/// language's way ("5.010" in Vietnamese, "5,010" in English), a minus sign
/// (U+2212) under zero and, when `sign`, a plus over it.
pub fn num(n: i64, sign: bool) -> String {
    num_in(lang(), n, sign)
}

/// `num` in `lang`.
pub fn num_in(lang: Lang, n: i64, sign: bool) -> String {
    let digits = n.unsigned_abs().to_string();
    let sep = if lang == Lang::Vi { '.' } else { ',' };
    let mut out = String::from(if n < 0 { "−" } else if sign && n > 0 { "+" } else { "" });
    for (i, d) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(sep);
        }
        out.push(d);
    }
    out
}

/// Writes `template` to `out` with each `{}` replaced by the next of `args`.
pub fn fill(out: &mut String, template: &str, args: &[u32]) {
    use std::fmt::Write;
    let mut parts = template.split("{}");
    if let Some(first) = parts.next() {
        out.push_str(first);
    }
    for (i, part) in parts.enumerate() {
        if let Some(n) = args.get(i) {
            let _ = write!(out, "{n}");
        }
        out.push_str(part);
    }
}

thread_local! {
    static FILLED: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
}

/// Calls `f` with `s` filled with `args`, in a buffer kept between calls, so
/// that text drawn every frame does not allocate. Not re-entrant: do not
/// call it again inside `f` (`common::label` has its own buffer and may be).
pub fn with_filled<R>(s: S, args: &[u32], f: impl FnOnce(&str) -> R) -> R {
    FILLED.with(|buf| {
        let mut buf = buf.borrow_mut();
        buf.clear();
        fill(&mut buf, tr(s), args);
        f(&buf)
    })
}

/// `fill` into a new string, for popups that keep their text.
pub fn filled(s: S, args: &[u32]) -> String {
    let mut out = String::new();
    fill(&mut out, tr(s), args);
    out
}

/// Every UI string, both languages, for `common::preload_letters`.
pub fn all_strings() -> impl Iterator<Item = &'static str> {
    TABLE.iter().flatten().copied().chain(CARDS.with(Cell::get).into_iter().flatten().copied()).chain(
        proto::GAME_IDS
            .into_iter()
            .filter_map(game_hint_vi)
            .flatten(),
    )
}

/// `s` in the current language.
pub fn tr(s: S) -> &'static str {
    let (i, l) = (s as usize, lang() as usize);
    match TABLE.get(i) {
        Some(pair) => pair[l],
        None => CARDS.with(|c| c.get()[l].get(i - TABLE.len()).copied().unwrap_or("")),
    }
}

/// The name of a points tier (see `points::TIERS`).
pub fn tier_name(index: usize) -> &'static str {
    tr([S::TierSpark, S::TierPulse, S::TierNeon, S::TierNova, S::TierQuasar][index.min(4)])
}

/// A game's controls hint in Vietnamese, by game id; `None` keeps the
/// game's own English lines.
fn game_hint_vi(id: &str) -> Option<[&'static str; 2]> {
    Some(match id {
        "hook_miner" => ["Space/Enter/nhấn: thả móc", "Đạt mục tiêu trước giờ"],
        "link_tiles" => ["Nhấn hai ô giống nhau", "Đường nối rẽ tối đa hai lần"],
        "star_flock" => ["A/D hoặc mũi tên: lướt", "Tự bắn, nhặt pin năng lượng"],
        "tien_len" => ["Nhấn chọn bài, rồi bấm Đánh", "Mũi tên+Lên chọn, Xuống qua"],
        "lantern_quays" => ["Chạm hoặc dùng phím mũi tên", "Phím cách để xác nhận"],
        "poker" => ["Nhấn một nút để chơi Hold'em", "Hai lá riêng + năm lá chung"],
        "bomb_factory" => ["Mũi tên hoặc WASD: di chuyển", "Space/Enter: thả bóng nước"],
        "solitaire" => ["Nhấn một chồng để đi bài", "Kéo bài thả vào chồng khác"],
        "xi_dach" => ["Nhấn Rút bài để lấy thêm lá", "Nhấn Dằn khi đủ 16 điểm"],
        _ => return None,
    })
}

/// The featured card's one line about a game, by game id.
pub fn game_line(id: &str) -> Option<S> {
    Some(match id {
        "hook_miner" => S::LineHookMiner,
        "link_tiles" => S::LineLinkTiles,
        "star_flock" => S::LineStarFlock,
        "tien_len" => S::LineTienLen,
        "poker" => S::LinePoker,
        "lantern_quays" => S::LineQuays,
        "bomb_factory" => S::LineBombFactory,
        "solitaire" => S::LineSolitaire,
        "xi_dach" => S::LineXiDach,
        _ => return None,
    })
}

/// A game's two controls lines (`ArcadeGame::controls_hint`) in the current
/// language.
pub fn game_hint(id: &str, own: [&'static str; 2]) -> [&'static str; 2] {
    match lang() {
        Lang::Vi => game_hint_vi(id).unwrap_or(own),
        Lang::En => own,
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::common::drawable;

    pub fn card_file(file: &str) -> String {
        std::fs::read_to_string(format!("{}/assets/{file}", env!("CARGO_MANIFEST_DIR"))).expect(file)
    }

    #[test]
    fn every_string_has_both_languages_and_draws_with_the_fonts() {
        assert_eq!(TABLE.len(), KEYS.len());
        for (key, pair) in KEYS.iter().zip(TABLE) {
            for s in pair {
                assert!(!s.trim().is_empty(), "{key:?} is empty");
                let bad: String = s.chars().filter(|&c| !drawable(c)).collect();
                assert!(bad.is_empty(), "{key:?} has characters no font draws: {bad:?}");
            }
        }
        for id in proto::GAME_IDS {
            let lines = game_hint_vi(id).expect("a Vietnamese hint for every game");
            assert!(lines.iter().all(|s| s.chars().all(drawable)), "{id}");
        }
    }

    #[test]
    fn both_card_files_hold_every_card_key_in_order_and_draw_with_the_font() {
        for file in CARD_FILES {
            let text = card_file(file);
            assert!(!text.replace("\\n", "").contains('\\'), "{file}: no escapes but \\n, so a value is the text between its quotes");
            let values = parse_cards(text.clone().leak()).expect(file);
            let lines: Vec<String> = CARD_KEYS.iter().zip(values).map(|(k, v)| format!("  \"{k}\": \"{}\"", v.replace('\n', "\\n"))).collect();
            assert_eq!(text, format!("{{\n{}\n}}\n", lines.join(",\n")), "{file}: one \"Key\": \"text\" line per key, in the order of the keys");
            for (key, s) in CARD_KEYS.iter().zip(values) {
                assert!(!s.trim().is_empty(), "{file}: {key} is empty");
                let bad: String = s.chars().filter(|&c| c != '\n' && !drawable(c)).collect();
                assert!(bad.is_empty(), "{file}: {key} has characters the font cannot draw: {bad:?}");
            }
        }
    }

    #[test]
    fn a_strings_file_missing_a_key_is_refused() {
        assert!(parse_cards("<!DOCTYPE html><html lang=\"en\">").is_none(), "a page served in place of the file");
        let text = card_file(CARD_FILES[1]);
        let cut = text.replace("\n  \"TlPass\": \"Bỏ lượt\\nQua\",", "");
        assert!(cut != text && parse_cards(cut.leak()).is_none());
        assert!(parse_cards(text[..text.rfind('}').unwrap()].to_string().leak()).is_none(), "a file cut before its closing brace");
        assert!(parse_cards(text.leak()).is_some());
    }

    #[test]
    fn an_amount_is_grouped_the_languages_way_with_a_true_minus() {
        set_lang(Lang::Vi);
        assert_eq!(num(5010, false), "5.010");
        assert_eq!(num(-1_234_567, false), "−1.234.567");
        assert_eq!(num(40, true), "+40");
        set_lang(Lang::En);
        assert_eq!(num(5010, false), "5,010");
        assert_eq!(num(-20, true), "−20");
        assert_eq!((num(0, true), num(999, false), num(1000, true)), ("0".into(), "999".into(), "+1,000".into()));
        assert_eq!(num(i64::MIN, false), "−9,223,372,036,854,775,808");
        assert!(num(-1000, true).chars().all(drawable));
    }

    #[test]
    fn fill_puts_numbers_in_order() {
        let mut out = String::new();
        fill(&mut out, "Time up: {} of {} points", &[12, 600]);
        assert_eq!(out, "Time up: 12 of 600 points");
        // Every template has as many `{}` in Vietnamese as in English.
        for (key, [en, vi]) in KEYS.iter().zip(TABLE) {
            assert_eq!(en.matches("{}").count(), vi.matches("{}").count(), "{key:?}");
        }
        let [en, vi] = CARDS.with(Cell::get);
        for (key, (en, vi)) in CARD_KEYS.iter().zip(en.iter().zip(vi)) {
            assert_eq!(en.matches("{}").count(), vi.matches("{}").count(), "{key}");
        }
    }

    #[test]
    fn switching_language_switches_every_lookup() {
        set_lang(Lang::Vi);
        assert_eq!(tr(S::Games), "Trò chơi");
        assert_eq!(tr(S::TlHint), "Gợi ý");
        assert_eq!(tier_name(3), "Tân Tinh");
        set_lang(Lang::En);
        assert_eq!(tr(S::Games), "Games");
        assert_eq!(tr(S::TlHint), "Hint");
        assert_eq!(tier_name(9), "Quasar");
    }
}
