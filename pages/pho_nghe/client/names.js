import { seatColorsFrom } from '../../shared/client/colors.js';

const CRAFTS = {
  bake: { en: 'Bakers', vi: 'Thợ bánh', colors: [0xe7a04b, 0x8a5b3d] },
  garden: { en: 'Gardeners', vi: 'Thợ vườn', colors: [0x4fa35a, 0xc8dd6b] },
  kite: { en: 'Kite makers', vi: 'Thợ diều', colors: [0x3f97d6, 0xffd166] },
  pot: { en: 'Potters', vi: 'Thợ gốm', colors: [0xb5583c, 0xf0e2c8] },
  boat: { en: 'Boat builders', vi: 'Thợ thuyền', colors: [0x1f8f8c, 0xf7b7a3] },
  lamp: { en: 'Lantern makers', vi: 'Thợ đèn', colors: [0xd64f86, 0x5a4a8c] },
  wood: { en: 'Carpenters', vi: 'Thợ mộc', colors: [0x76604f, 0x9fd3c7] },
  music: { en: 'Musicians', vi: 'Nhạc công', colors: [0x7d5cc6, 0xb8e0f0] },
};

const PEOPLE = {
  'bake.nep': { name: 'Cô Nếp', en: 'Lights the first oven of the day', vi: 'Nhóm lò sớm nhất phố' },
  'bake.me': { name: 'Chú Mè', en: 'Sprinkles sesame on everything', vi: 'Món nào cũng rắc mè' },
  'bake.su': { name: 'Bé Su', en: 'Official taster', vi: 'Chuyên nếm bánh thử' },
  'garden.la': { name: 'Bà Lá', en: 'Knows every seed by name', vi: 'Thuộc tên từng hạt giống' },
  'garden.cai': { name: 'Anh Cải', en: 'Waters twice, sings once', vi: 'Tưới hai lần, hát một bài' },
  'garden.dau': { name: 'Bé Đậu', en: 'Grows a bean on the windowsill', vi: 'Trồng đậu bên cửa sổ' },
  'kite.may': { name: 'Chị Mây', en: 'Always looking up', vi: 'Lúc nào cũng nhìn lên trời' },
  'kite.tre': { name: 'Ông Tre', en: 'Bends bamboo by feel', vi: 'Uốn tre không cần thước' },
  'kite.gio': { name: 'Bé Gió', en: 'Runs faster than the string', vi: 'Chạy nhanh hơn dây diều' },
  'pot.men': { name: 'Cô Men', en: 'Mixes the blue nobody can copy', vi: 'Pha màu men xanh riêng' },
  'pot.gom': { name: 'Bác Gốm', en: 'Never dropped a bowl, almost', vi: 'Gần như chưa làm vỡ bát nào' },
  'pot.dat': { name: 'Bé Đất', en: 'Mud up to the elbows', vi: 'Lấm đất tới khuỷu tay' },
  'boat.cheo': { name: 'Chú Chèo', en: 'Rows home for lunch', vi: 'Chèo thuyền về ăn trưa' },
  'boat.buom': { name: 'Chị Buồm', en: 'Patches sails with old shirts', vi: 'Vá buồm bằng áo cũ' },
  'boat.song': { name: 'Bé Sóng', en: 'Collects round stones', vi: 'Sưu tầm sỏi tròn' },
  'lamp.dom': { name: 'Bà Đóm', en: 'Folds a lantern in one breath', vi: 'Gấp đèn trong một hơi thở' },
  'lamp.nen': { name: 'Anh Nến', en: 'Afraid of the dark', vi: 'Làm đèn vì sợ tối' },
  'lamp.sao': { name: 'Bé Sao', en: 'Counts lights to fall asleep', vi: 'Đếm đèn để dễ ngủ' },
  'wood.muc': { name: 'Bác Mực', en: 'Measures three times', vi: 'Đo ba lần mới cưa' },
  'wood.bao': { name: 'Chị Bào', en: 'Makes chairs that never wobble', vi: 'Đóng ghế không bao giờ kênh' },
  'wood.dinh': { name: 'Bé Đinh', en: 'Pockets full of nails', vi: 'Túi lúc nào cũng đầy đinh' },
  'music.sao': { name: 'Anh Sáo', en: 'Plays to the ducks', vi: 'Thổi sáo cho vịt nghe' },
  'music.trong': { name: 'Chú Trống', en: 'Wakes the street on time', vi: 'Đánh thức cả phố đúng giờ' },
  'music.dan': { name: 'Cô Đàn', en: 'Tunes by the rain', vi: 'Lên dây theo tiếng mưa' },
};

export const crafts = Object.keys(CRAFTS);
export const craftOf = id => id.split('.')[0];
export const craftName = (craft, lang) => CRAFTS[craft][lang];
export const craftColors = id => CRAFTS[craftOf(id)].colors;
export const peopleOf = craft => Object.keys(PEOPLE).filter(id => craftOf(id) == craft);
export const isPerson = id => Object.hasOwn(PEOPLE, id ?? '');
export const personName = id => PEOPLE[id].name;
export const personLine = (id, lang) => PEOPLE[id][lang];

export const seatColors = seatColorsFrom(craftColors);
