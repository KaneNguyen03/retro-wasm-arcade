import { seatColorsFrom } from '../../shared/client/colors.js';

const TEAMS = {
  sea: ['Sea team', 'Đội biển', 0x1f9496, 0x105259, {
    nhai: ['Kình', 'Frogman', 'Người nhái'],
    lai: ['Sóng', 'Boat driver', 'Lái xuồng'],
    sung: ['Cồn', 'Boat gunner', 'Xạ thủ xuồng'],
  }],
  rescue: ['Rescue team', 'Đội giải cứu', 0xab3a2b, 0x661c16, {
    pha: ['Búa', 'Breacher', 'Phá cửa'],
    day: ['Vọ', 'Rope climber', 'Đu dây'],
    y: ['Sen', 'Medic', 'Cứu thương'],
  }],
  bomb: ['Bomb squad', 'Đội gỡ mìn', 0xd5762c, 0x874317, {
    min: ['Đá', 'Mine clearer', 'Gỡ mìn'],
  }],
  forest: ['Forest team', 'Đội rừng', 0x9aaa3e, 0x5a6824, {
    tia: ['Lá', 'Marksman', 'Bắn tỉa'],
  }],
};

export const crafts = Object.keys(TEAMS);
export const craftOf = id => id.split('.')[0];
export const unitOf = id => id.split('.')[1];
export const peopleOf = team => Object.keys(TEAMS[team][4]).map(unit => `${team}.${unit}`);
export const isPerson = id => typeof id == 'string' && crafts.some(team => peopleOf(team).includes(id));
const person = id => TEAMS[craftOf(id)][4][unitOf(id)];
export const personName = id => person(id)[0];
export const personLine = (id, lang) => person(id)[lang == 'vi' ? 2 : 1];
export const craftName = (team, lang) => TEAMS[team][lang == 'vi' ? 1 : 0];
export const craftColors = id => TEAMS[craftOf(id)].slice(2, 4);
export const seatColors = seatColorsFrom(craftColors);
