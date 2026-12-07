//! Every string the hub shows, in English and Vietnamese, in one table.
//!
//! `tr(S::Play)` gives the string in the current language. The language
//! starts from the player's choice in settings (`ui.lang` in localStorage:
//! 1 English, 2 Vietnamese), or else from the browser's language.
//!
//! Game titles stay as they are in both languages (they are names). The
//! games' status, banners, popups and end reasons are in the table too
//! (the "Inside the games" block), with `{}` filled by `fill`.
//!
//! Strings may only use characters the fonts can draw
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
}

pub fn lang() -> Lang {
    LANG.with(|l| l.get())
}

/// Switches language and remembers the choice.
pub fn set_lang(lang: Lang) {
    LANG.with(|l| l.set(lang));
    store_set(LANG_KEY, if lang == Lang::En { 1 } else { 2 });
}

macro_rules! strings {
    ($($key:ident => $en:expr, $vi:expr;)*) => {
        /// A UI string; see `tr`.
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        #[allow(dead_code)]
        pub enum S { $($key),* }
        /// English and Vietnamese, in the order of `S`.
        const TABLE: &[[&str; 2]] = &[$([$en, $vi]),*];
        #[cfg(test)]
        const KEYS: &[S] = &[$(S::$key),*];
    };
}

strings! {
    // Navigation
    Games => "Games", "Trò chơi";
    Ranking => "Ranking", "Xếp hạng";
    Shop => "Shop", "Cửa hàng";
    Profile => "Profile", "Hồ sơ";

    // Top bar and lobby
    Player => "Player", "Người chơi";
    Pts => "pts", "điểm";
    Featured => "FEATURED", "NỔI BẬT";
    Play => "PLAY", "CHƠI";
    AllGames => "All games", "Tất cả trò chơi";
    Best => "BEST", "KỶ LỤC";
    New => "NEW", "MỚI";
    ComingSoon => "COMING SOON", "SẮP RA MẮT";
    HintTouch => "Tap a card to play", "Chạm vào thẻ để chơi";
    HintKeys => "Click a card or press 1-7", "Nhấn vào thẻ hoặc phím 1-7";

    // Ranking (no backend yet)
    RankTitle => "Weekly ranking", "Bảng xếp hạng tuần";
    RankLine => "Climb the board with points from every game.", "Leo hạng bằng điểm từ mọi trò chơi.";
    RankResets => "Resets every Monday", "Làm mới mỗi thứ Hai";
    Preview => "PREVIEW", "XEM TRƯỚC";
    You => "You", "Bạn";
    ThisWeek => "This week", "Tuần này";

    // Shop (no backend yet)
    ShopTitle => "Item shop", "Cửa hàng vật phẩm";
    ShopLine => "Trade points for skins, badges and titles.", "Đổi điểm lấy giao diện, huy hiệu, danh hiệu.";
    Skins => "Skins", "Giao diện";
    Badges => "Badges", "Huy hiệu";
    Titles => "Titles", "Danh hiệu";
    ItemEmber => "Ember glider", "Tàu Than Hồng";
    ItemFrost => "Frost glider", "Tàu Băng Giá";
    ItemJade => "Jade tank", "Xe tăng Ngọc";
    ItemOrbit => "Orbit badge", "Huy hiệu Quỹ Đạo";
    ItemCrown => "Crown badge", "Huy hiệu Vương Miện";
    ItemOwl => "Night Owl", "Cú Đêm";
    ItemChef => "Combo Chef", "Bếp Trưởng Combo";
    YouHave => "You have", "Bạn có";

    // Honesty about local points, wherever points are shown
    LocalPoints => "Points are saved on this device only.", "Điểm chỉ được lưu trên máy này.";
    LocalReset => "They may reset when online accounts arrive.", "Có thể bị đặt lại khi có tài khoản trực tuyến.";
    OnDevice => "on this device", "trên máy này";

    // Profile
    Edit => "EDIT", "SỬA";
    Points => "Points", "Điểm";
    Runs => "Runs", "Lượt chơi";
    NextRank => "Next rank", "Hạng tiếp theo";
    TopRank => "Top rank reached", "Đã đạt hạng cao nhất";
    BestScores => "Best scores", "Kỷ lục từng trò";
    Plays => "plays", "lượt";
    TierSpark => "Spark", "Tia Lửa";
    TierPulse => "Pulse", "Nhịp Sáng";
    TierNeon => "Neon", "Neon";
    TierNova => "Nova", "Tân Tinh";
    TierQuasar => "Quasar", "Chuẩn Tinh";

    // Settings
    Settings => "Settings", "Cài đặt";
    Sound => "Sound effects", "Hiệu ứng âm thanh";
    Music => "Music", "Nhạc nền";
    Glow => "Glow", "Phát sáng";
    Motion => "Reduce motion", "Giảm chuyển động";
    Language => "Language", "Ngôn ngữ";
    MusicNeedsSound => "Needs sound effects on", "Cần bật hiệu ứng âm thanh";
    English => "English", "English";
    Vietnamese => "Tiếng Việt", "Tiếng Việt";
    PkPeekHint => "Drag up to peek, tap to turn", "Vuốt lên để hé, chạm để lật";
    AutoFlip => "Turn my cards at once", "Tự lật bài của tôi";
    PkAllIn => "All in!", "Tất tay!";
    PkPreCheckFold => "Check/Fold", "Xem/Bỏ";
    PkPreCallAny => "Check/Call", "Xem/Theo";
    PkCapReached => "No raise", "Không tố được";
    PkNextHand => "NEXT HAND", "VÁN TIẾP";
    PkHandNo => "Hand", "Ván";
    PkWaitOthers => "Waiting for others…", "Chờ người khác…";
    PkStartsIn => "Starts in {}s", "Bắt đầu sau {}s";
    PkHigh => "High card", "Mậu thầu";
    PkPair => "Pair of {}", "Đôi {}";
    PkTwoPair => "Two pair", "Hai đôi";
    PkTrips => "Three {}s", "Sám {}";
    PkStraight => "Straight", "Sảnh";
    PkFlush => "Flush", "Thùng";
    PkFullHouse => "Full house", "Cù lũ";
    PkQuads => "Four {}s", "Tứ quý {}";
    PkStraightFlush => "Straight flush", "Thùng phá sảnh";
    TlSort => "SORT", "Xếp";
    CardStyle => "Cards", "Lá bài";
    CardsClassic => "Classic", "Cổ điển";
    CardsNeon => "Neon", "Neon";
    TableFelt => "Felt", "Màu bàn";
    FeltGreen => "Green", "Xanh lá";
    FeltBlue => "Blue", "Xanh biển";
    FourColour => "4-colour deck", "Bài 4 màu";
    ClassicOnly => "With classic cards", "Khi dùng bài cổ điển";

    // Online: the server ledger, the live board, the account (src/online.rs)
    OnlineCaption => "online", "trực tuyến";
    Live => "LIVE", "TRỰC TIẾP";
    Loading => "LOADING", "ĐANG TẢI";
    OfflineChip => "OFFLINE", "NGOẠI TUYẾN";
    RankOffline => "The arcade server cannot be reached right now.", "Hiện chưa kết nối được máy chủ trò chơi.";
    RankOfflineLocal => "Points are kept on this device until it is back.", "Điểm được giữ trên máy này cho đến khi có kết nối.";
    NotRanked => "Not ranked yet: finish a run that scores", "Chưa có hạng: hãy ghi điểm một lượt";
    OnlinePoints => "Points are saved to your online account.", "Điểm được lưu vào tài khoản trực tuyến.";
    GoogleLinked => "Signed in with Google: points on every device.", "Đã đăng nhập Google: điểm trên mọi thiết bị.";
    RecoveryHint => "The recovery code moves this account to another device.", "Mã khôi phục chuyển tài khoản sang thiết bị khác.";
    CopyCode => "SHOW CODE", "XEM MÃ";
    UseCode => "ENTER CODE", "NHẬP MÃ";
    GoogleSignIn => "SIGN IN WITH GOOGLE", "ĐĂNG NHẬP BẰNG GOOGLE";
    SignOut => "SIGN OUT", "ĐĂNG XUẤT";
    InAppHint => "Zalo and Facebook browsers block Google: use the code.", "Trình duyệt Zalo, Facebook chặn Google: hãy dùng mã.";

    // In a game
    Paused => "PAUSED", "TẠM DỪNG";
    Resume => "RESUME", "TIẾP TỤC";
    Restart => "RESTART", "CHƠI LẠI";
    Lobby => "LOBBY", "SẢNH";
    PlayAgain => "PLAY AGAIN", "CHƠI LẠI";
    Won => "CLEARED!", "CHIẾN THẮNG!";
    Lost => "GAME OVER", "HẾT LƯỢT";
    Score => "SCORE", "ĐIỂM SỐ";
    NewBest => "NEW BEST!", "KỶ LỤC MỚI!";
    Earned => "Points earned", "Điểm nhận được";
    Saving => "Saving…", "Đang lưu…";
    NotSaved => "Not saved", "Chưa lưu được";
    KeysResume => "P or Space: resume", "P hoặc Space: tiếp tục";
    KeysAgain => "Space: play again", "Space: chơi lại";
    BarRoom => "Room", "Phòng";
    SheetBack => "Back to the table", "Về bàn";
    SheetSound => "Sound", "Âm thanh";
    SheetMusic => "Music", "Nhạc";
    SheetLeave => "Leave the table", "Rời bàn";
    SheetLive => "Live table: a bot plays when time runs out", "Bàn không dừng: hết giờ máy đánh thay bạn";
    LeaveAsk => "Leave the table?", "Rời bàn?";
    LeaveBody => "A bot will play this hand for you.", "Ván đang chơi sẽ được máy đánh thay bạn.";
    LeaveStay => "Stay", "Ở lại";
    LeaveGo => "Leave", "Rời bàn";
    SeatKept => "Seat kept: a bot plays for you", "Đã giữ ghế: máy đánh thay bạn";
    Soon => "SOON", "SẮP CÓ";
    RankEmpty => "Play any game to earn points.", "Chơi bất kỳ trò nào để nhận điểm.";
    RankOpens => "The board opens with online accounts.", "Bảng mở khi có tài khoản trực tuyến.";

    // Inside the games: status, banners, popups, the pad button. `{}` is
    // filled in order by `fill`.
    Level => "LEVEL", "MÀN";
    Wave => "WAVE", "ĐỢT";
    Flock => "FLOCK", "ĐÀN";
    Lives => "LIVES", "MẠNG";
    Time => "TIME", "GIỜ";
    Goal => "GOAL", "MỤC TIÊU";
    Foes => "FOES", "ĐỊCH";
    PairsLeft => "PAIRS LEFT", "CẶP CÒN";
    Wisps => "WISPS", "MA";
    Charges => "CHARGES", "BOM";
    Gun => "GUN", "SÚNG";
    Fire => "FIRE", "BẮN";
    Bomb => "BOMB", "BOM";
    TimeUp => "TIME UP", "HẾT GIỜ";
    GoalLine => "have {} points at time-up", "đạt {} điểm trước khi hết giờ";
    TankLost => "TANK LOST", "MẤT XE TĂNG";
    CoreBreached => "CORE BREACHED", "LÕI BỊ PHÁ";
    GliderLost => "GLIDER LOST", "MẤT TÀU";
    BoardCleared => "BOARD CLEARED", "XONG BÀN";
    MazeCleared => "MAZE CLEARED", "XONG MÊ CUNG";
    SapperDown => "SAPPER DOWN", "BẠN ĐÃ GỤC";
    Reshuffled => "NO MOVES LEFT - RESHUFFLED", "HẾT NƯỚC ĐI - XÁO LẠI";
    WaveClear => "WAVE CLEAR +{}", "XONG ĐỢT +{}";
    FlockCleared => "FLOCK CLEARED +{}", "XONG ĐÀN +{}";
    TimeBonus => "TIME BONUS +{}", "THƯỞNG GIỜ +{}";
    Combo => "COMBO x{}", "CHUỖI x{}";
    GunUp => "GUN UP", "NÂNG SÚNG";

    // Why a run ended, under the results headline.
    WhyTimeUp => "Time up: {} of {} points", "Hết giờ: {} / {} điểm";
    WhyTankLost => "Your tank fell on wave {}", "Xe tăng bị hạ ở đợt {}";
    WhyCoreLost => "The core fell on wave {}", "Lõi bị phá ở đợt {}";
    WhyPairsLeft => "Time up with {} pairs left", "Hết giờ, còn {} cặp";
    WhyBoardCleared => "Board cleared with {}s to spare", "Xong bàn, còn dư {} giây";
    WhyGliderLost => "Glider lost on flock {}", "Mất tàu ở đàn {}";
    WhyCaught => "Caught by a wisp", "Bị ma bắt";
    WhyOwnBlast => "Caught in a blast", "Dính vụ nổ";
    WhyMazeCleared => "Maze cleared in {}s", "Xong mê cung trong {} giây";
    WhyPlace => "You finished in place {} of 4", "Bạn về thứ {} trên 4";

    // Tiến lên (src/games/tien_len.rs)
    TlPlay => "PLAY", "Đánh";
    TlPass => "PASS", "Qua";
    TlHint => "HINT", "Mách nước";
    TlPassed => "PASS", "QUA LƯỢT";
    TlYourTurn => "Your turn", "Đến lượt bạn";
    TlYourLead => "Your lead: play any combination", "Bạn đi trước: đánh tự do";
    TlStartLow => "First play: include your lowest card", "Lượt đầu: phải có lá thấp nhất";
    TlThinking => "is thinking", "đang tính";
    TlNotCombo => "Those cards are not a combination", "Các lá này không thành bộ";
    TlNoBeat => "That does not beat the table", "Không chặn được bài trên bàn";
    TlNothingBeats => "Nothing beats it: pass", "Không có bài chặn: qua lượt";
    TlKeepCards => "Hint: pass and keep your cards", "Mách nước: qua, giữ bài lại";
    TlPickFirst => "Pick cards first", "Hãy chọn bài trước";
    TlCantPass => "You lead: you cannot pass", "Bạn đi trước, không được qua";
    TlWait => "Wait for your turn", "Chờ đến lượt bạn";
    TlChop => "CHOP!", "Chặt!";
    TlInstant => "INSTANT WIN!", "TỚI TRẮNG!";
    TlHome => "OUT!", "VỀ!";
    AutoFinish => "Auto-finish (Tiến lên)", "Tự về (Tiến lên)";
    TlFirst => "1st", "1";
    TlSecond => "2nd", "2";
    TlThird => "3rd", "3";
    TlFourth => "4th", "4";
    TlEasy => "EASY", "DỄ";
    TlNormal => "NORMAL", "VỪA";
    TlHard => "HARD", "KHÓ";
    TlRanking => "Hand ranking", "Xếp hạng ván";
    TlRoomBeginner => "Beginner table", "Bàn tập";
    TlRoomStandard => "Standard table", "Bàn thường";
    TlRoomMasters => "Masters table", "Bàn cao thủ";
    LbPick => "Pick a table", "Chọn bàn";
    LbTlTagline => "Play all 13 cards first to win · 2s are highest", "Đánh hết 13 lá trước là thắng · Heo (2) lớn nhất";
    LbPkLine => "Free practice chips · no coins", "Chip tập miễn phí · không tính xu";
    LbPkPractice => "Practice with bots", "Chơi thử với máy";
    LbPkPracticeLine => "5 bots · Blinds 10/20 · 1,000 chips", "5 máy · Mù 10/20 · 1.000 chip";
    LbQuick => "Quick table", "Vào bàn nhanh";
    LbQuickLine => "Real players + bots", "Người thật + máy";
    LbFriends => "Play with friends", "Chơi với bạn bè";
    LbFriendsBody => "Make a private room, send the link to friends.", "Tạo phòng riêng, gửi link cho bạn bè.";
    LbFriendsBots => "Bots fill empty seats.", "Ghế trống có máy chơi thay.";
    LbOffline => "Online play needs a connection", "Cần mạng để chơi trực tuyến";
    LbCreate => "Create room", "Tạo phòng";
    LbCode => "Enter code", "Nhập mã";
    LbBack => "Back", "Quay lại";
    LbPractice => "Practice with bots", "Luyện với máy";
    LbNoCoins => "Bots only: no coins", "Chơi với máy: không tính xu";
    LbLast => "Last played", "Lần trước";
    LbBots => "{} bots", "{} máy";
    LbEasy => "Easy", "Dễ";
    LbNormal => "Normal", "Vừa";
    LbHard => "Hard", "Khó";
    LbReward => "Reward points x{}", "Điểm thưởng x{}";
    PkFold => "FOLD", "ÚP BÀI";
    PkCheck => "CHECK", "XEM";
    PkCall => "CALL", "THEO";
    PkRaise => "RAISE TO", "TĂNG ĐẾN";
    PkChips => "Practice chips", "Chip tập";
    PkPot => "Pot", "Tổng bàn";
    PkBet => "Bet", "Đã đặt";
    PkPreflop => "Before the flop", "Trước bài chung";
    PkFlop => "Flop", "Ba bài chung";
    PkTurn => "Turn", "Bài chung thứ tư";
    PkRiver => "River", "Bài chung cuối";
    PkYourTurn => "Your turn", "Đến lượt bạn";
    PkWaiting => "Waiting for a move", "Đợi lượt chơi";
    PkFolded => "Folded", "Đã úp";
    PkWhyWin => "You finished with more practice chips", "Bạn kết thúc với nhiều chip tập hơn";
    PkWhyLoss => "You finished with fewer chips than you started with", "Bạn kết thúc với ít chip hơn lúc đầu";
    PkHalf => "HALF", "NỬA";
    PkPotSize => "POT", "TỔNG";
    PkMax => "MAX", "TỐI ĐA";
    PkLeaveSure => "LEAVE?", "RỜI BÀN?";
    // Online tables (src/games/tien_len/online.rs).
    TlOnlineTitle => "Online tables", "Bàn chơi online";
    TlOnlineNote => "Real players; bots fill empty seats", "Người thật chơi cùng; máy vào ghế trống";
    TlQuickJoin => "QUICK JOIN", "VÀO NHANH";
    TlCreateRoom => "CREATE ROOM", "TẠO PHÒNG";
    TlJoinCode => "ENTER CODE", "NHẬP MÃ";
    TlBack => "BACK", "QUAY LẠI";
    TlCancel => "CANCEL", "HỦY";
    TlConnecting => "Connecting...", "Đang kết nối...";
    TlReconnecting => "Reconnecting... your seat is kept", "Đang kết nối lại... ghế vẫn được giữ";
    TlRoomCode => "Room code", "Mã phòng";
    TlShare => "SHARE LINK", "GỬI LINK";
    TlStart => "START", "BẮT ĐẦU";
    TlLeave => "LEAVE", "RỜI BÀN";
    TlAgain => "PLAY AGAIN", "CHƠI TIẾP";
    TlWaitingHost => "Waiting for the host to start", "Chờ chủ phòng bắt đầu";
    TlStartsIn => "Starting in", "Bắt đầu sau";
    TlNextHand => "Next hand in", "Ván mới sau";
    TlEmptySeat => "Empty seat", "Ghế trống";
    TlBotTag => "BOT", "MÁY";
    TlAwayTag => "AWAY", "VẮNG";
    TlOfflineTag => "OFFLINE", "MẤT MẠNG";
    TlHostTag => "HOST", "CHỦ PHÒNG";
    TlReadyTag => "READY", "SẴN SÀNG";
    TlGuest => "Guest", "Khách";
    TlNextSeat => "You sit down when this hand ends", "Bạn vào ghế khi ván này kết thúc";
    TlYouWon => "You won!", "Bạn thắng!";
    TlHandOver => "Hand over", "Hết ván";
    TlAborted => "Hand cancelled: stakes returned", "Ván bị hủy: đã trả lại xu";
    TlCoins => "coins", "xu";
    TlPracticeTable => "Practice table: no coins", "Bàn tập: không tính xu";
    TlStakeThisHand => "Coins this hand", "Xu ván này";
    TlNoStake => "No coins for you this hand", "Ván này bạn không tính xu";
    TlPublicTable => "Public table", "Bàn công khai";
    TlPrivateRoom => "Private room", "Phòng riêng";
    TlShareHint => "Send the link in Zalo or Messenger", "Gửi link qua Zalo hoặc Messenger";
    TlErrUnknownRoom => "No room has this code", "Không có phòng với mã này";
    TlErrFull => "This table is full", "Bàn đã đủ người";
    TlErrBusy => "Too many tries: wait a while", "Thử quá nhiều lần: đợi một lát";
    TlErrTableBusy => "The table is busy: try again", "Bàn đang bận: thử lại nhé";
    TlErrUnreachable => "The server cannot be reached", "Không kết nối được máy chủ";
    TlErrSeatLost => "Your seat was given up", "Ghế của bạn đã được nhường";
    TlErrReplaced => "This table is open in another tab", "Bàn đang mở ở thẻ khác";
    TlErrOther => "Something went wrong", "Có lỗi xảy ra";
    TlReactNice => "Nice!", "Hay!";
    TlReactHurry => "Hurry up!", "Nhanh lên!";
    TlReactGg => "Good game", "Ván hay";
    TlReactOops => "Oops!", "Ối!";
    TlPlayedForYou => "Time up: a bot played for you", "Hết giờ: máy đánh thay bạn";
    TlRemove => "REMOVE", "MỜI RA";
    TlAddBot => "+ BOT", "+ MÁY";
    TlNeedTwo => "Add a bot or invite a friend: 2 players to start", "Thêm máy hoặc mời bạn: cần 2 người để bắt đầu";
    TlPointsPerUnit => "points per unit", "điểm mỗi đơn vị";
    TlPointsShort => "pts", "điểm";
    PkStartChips => "chips", "chip";
    PkBlinds => "blinds", "mù";
    TlSetupHint => "Tap a bot's level to change it, X to remove it", "Chạm mức của máy để đổi, X để bỏ máy";
    TlSitDown => "SIT DOWN", "VÀO GHẾ";
    TlErrNoName => "No name chosen: the table was not opened", "Chưa chọn tên: chưa vào bàn";
    TlErrRemoved => "The host removed you from this room", "Chủ phòng đã mời bạn ra khỏi phòng";
    TlErrTooManyTables => "You are already at two tables", "Bạn đang ngồi ở hai bàn rồi";
    TlErrTooManyRooms => "You already have two open rooms", "Bạn đã mở hai phòng rồi";
    TlErrWrongGame => "This code is for another game", "Mã này dành cho trò khác";
    TlErrClosed => "This table has closed", "Bàn này đã đóng";
    TlErrTooFast => "Too many taps: wait a moment", "Bấm nhanh quá: đợi một chút";
    TlErrTablesFull => "The tables are full until 7:00 Vietnam time", "Các bàn đã kín đến 7 giờ sáng";
    TlErrDailyHands => "That is all the hands for today: come back tomorrow", "Hôm nay bạn đã chơi đủ số ván: mai quay lại nhé";
    ChatTitle => "CHAT", "TRÒ CHUYỆN";
    ChatSend => "SEND", "GỬI";
    ChatTurnOff => "CHAT OFF", "TẮT CHAT";
    ChatTurnOn => "CHAT ON", "BẬT CHAT";
    ChatIsOff => "The host turned chat off", "Chủ phòng đã tắt trò chuyện";
    ChatNothingYet => "No messages yet. Be nice!", "Chưa có tin nhắn. Nói chuyện lịch sự nhé!";
    ChatSlow => "Wait a moment", "Chờ một chút";
    ChatTooLong => "Too long", "Quá dài";
    ChatEmpty => "Nothing to send", "Chưa có gì để gửi";
    ChatEmoji => "That emoji can't be sent", "Emoji này không gửi được";
    ChatNotSeated => "Take a seat to chat", "Ngồi vào bàn để trò chuyện";
    ChatMute => "MUTE", "TẮT TIẾNG";
    ChatUnmute => "UNMUTE", "BẬT TIẾNG";
    FunTitle => "Stickers", "Nhãn dán";
    FunTurnOff => "Stickers off", "Tắt nhãn dán";
    FunTurnOn => "Stickers on", "Bật nhãn dán";
    FunIsOff => "Stickers are off here", "Nhãn dán đang tắt";
    FunThrowAt => "throw something!", "ném gì đó!";
    FunLost => "lost again...", "thua rồi...";
    FunHurry => "hurry up!", "đánh lẹ đi!";
    FunEasy => "Too easy!", "Dễ ợt!";
    FunIsThatAll => "Is that all?", "Chỉ vậy thôi hả?";
    FunLucky => "Just lucky!", "Hên thôi!";
    FunWatch => "Watch and learn", "Xem đây nè";
    FunTomato => "Tomato", "Cà chua";
    FunEgg => "Egg", "Trứng";
    FunSlipper => "Slipper", "Dép";
    FunBalloon => "Water", "Bóng nước";
    FunFlower => "Flower", "Hoa";
    FunHeart => "Heart", "Tim";
    FunBomb => "Bomb", "Bom";
    // Tiến lên rule options, the end-of-hand reveal, play conveniences.
    TlRules => "RULES", "LUẬT";
    TlSetup => "SETUP", "THIẾT LẬP";
    TlRulesTitle => "Table rules", "Luật bàn chơi";
    TlRuleSpade => "Out on the 3 of spades: double", "Về 3 bích: nhân đôi";
    TlRuleCong => "Cóng (no card played): pays double", "Cóng: chịu gấp đôi";
    TlRuleBombs => "Bombs count in left-overs", "Thối cả hàng";
    TlRuleNoTwo => "No finishing on a 2", "Cấm về bằng heo";
    TlRuleColour => "12 cards of one colour win", "12 lá đồng màu tới trắng";
    TlRulePay => "Payout", "Cách tính";
    TlPayPlace => "By place", "Theo hạng";
    TlPayAll => "Winner takes all", "Nhất ăn tất";
    TlPayCards => "By cards left", "Đếm lá";
    TlOn => "ON", "BẬT";
    TlOff => "OFF", "TẮT";
    TlRulesHostHint => "Tap a rule to change it", "Chạm vào luật để đổi";
    TlRulesSeeHint => "The host sets the rules", "Chủ phòng chọn luật";
    TlClose => "CLOSE", "ĐÓNG";
    TlPlaces => "Places", "Hạng";
    TlChopsCol => "Chops", "Chặt";
    TlLeftovers => "Left-overs", "Thối";
    TlTotal => "Total", "Tổng";
    TlCongTag => "CÓNG", "CÓNG";
    TlStuckTag => "STUCK ON A 2", "MẮC HEO";
    TlSpadeDouble => "Out on the 3 of spades: x2", "Về 3 bích: x2";
    TlSpadeShort => "3 of spades x2", "3 bích x2";
    TlFast => "FAST", "TUA NHANH";
    TlContinue => "CONTINUE", "TIẾP TỤC";
    TlSession => "Table", "Cả bàn";
    TlUnits => "units", "đơn vị";
    TlNoTwoFinish => "No finishing on a 2", "Không được về bằng heo";
    TlHoldCombos => "Hold a card for its combinations", "Chạm giữ lá để chọn bộ";
    TlBombHint => "A bomb can chop it", "Có bom chặt heo";
    TlPayLocked => "Played for coins: paid by place only", "Chơi xu: chỉ tính theo hạng";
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
    TABLE.iter().flatten().copied().chain(
        ["hook_miner", "tank_siege", "link_tiles", "star_flock", "bomb_maze", "tien_len", "poker"]
            .into_iter()
            .flat_map(|id| [false, true].into_iter().filter_map(move |t| game_hint_vi(id, t)))
            .flatten(),
    )
}

/// `s` in the current language.
pub fn tr(s: S) -> &'static str {
    TABLE[s as usize][lang() as usize]
}

/// The name of a points tier (see `points::TIERS`).
pub fn tier_name(index: usize) -> &'static str {
    tr([S::TierSpark, S::TierPulse, S::TierNeon, S::TierNova, S::TierQuasar][index.min(4)])
}

/// The menu-card hint of a game in Vietnamese, by game id; `None` keeps the
/// game's own English lines.
fn game_hint_vi(id: &str, touch: bool) -> Option<[&'static str; 2]> {
    Some(match (id, touch) {
        ("hook_miner", false) => ["SPACE hoặc NHẤN: thả móc", "Đạt mục tiêu trước giờ"],
        ("hook_miner", true) => ["CHẠM: thả móc", "Đạt mục tiêu trước giờ"],
        ("tank_siege", false) => ["WASD / MŨI TÊN: lái", "SPACE: bắn, giữ lõi"],
        ("tank_siege", true) => ["D-PAD: lái", "Nút BẮN: bắn, giữ lõi"],
        ("link_tiles", false) => ["NHẤN hai ô giống nhau", "Đường nối rẽ tối đa hai lần"],
        ("link_tiles", true) => ["CHẠM hai ô giống nhau", "Đường nối rẽ tối đa hai lần"],
        ("star_flock", false) => ["A/D hoặc MŨI TÊN: lướt", "Tự bắn, nhặt pin năng lượng"],
        ("star_flock", true) => ["KÉO: lướt tàu", "Tự bắn, nhặt pin năng lượng"],
        ("bomb_maze", false) => ["WASD / MŨI TÊN: đi", "SPACE: đặt bom, diệt 3 ma"],
        ("bomb_maze", true) => ["D-PAD: đi", "Nút BOM: diệt 3 ma"],
        ("tien_len", false) => ["NHẤN chọn bài, rồi bấm Đánh", "MŨI TÊN+LÊN chọn, XUỐNG qua"],
        ("tien_len", true) => ["CHẠM chọn bài, rồi bấm Đánh", "Chặn bài trên bàn hoặc Qua"],
        ("poker", _) => ["Chạm nút để chơi Hold em", "Bài riêng và bài chung"],
        _ => return None,
    })
}

/// A game's two hint lines in the current language.
pub fn game_hint(id: &str, touch: bool, own: [&'static str; 2]) -> [&'static str; 2] {
    match lang() {
        Lang::Vi => game_hint_vi(id, touch).unwrap_or(own),
        Lang::En => own,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::drawable;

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
        for id in ["hook_miner", "tank_siege", "link_tiles", "star_flock", "bomb_maze", "tien_len", "poker"] {
            for touch in [false, true] {
                let lines = game_hint_vi(id, touch).expect("a Vietnamese hint for every game");
                assert!(lines.iter().all(|s| s.chars().all(drawable)), "{id}");
            }
        }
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
    }

    #[test]
    fn switching_language_switches_every_lookup() {
        set_lang(Lang::Vi);
        assert_eq!(tr(S::Games), "Trò chơi");
        assert_eq!(tier_name(3), "Tân Tinh");
        set_lang(Lang::En);
        assert_eq!(tr(S::Games), "Games");
        assert_eq!(tier_name(9), "Quasar");
    }
}
