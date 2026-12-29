export const LEGIONS = {
  chu: ['Cobalts', 'Cobalt XIII', 0x1f5cc4, 0x6fb4f0],
  neo: ['Oathbound', 'Unending Crusade', 0xa8232c, 0xe6e2d6],
  den: ['Hushguard', 'Oathshade I', 0x6236b4, 0xf0c64a],
  lao: ['Fangpack', 'Stormfang VI', 0xcbb892, 0x7a4a2b],
  sun: ['Goldwalls', 'Golden Wall VII', 0xd99e1e, 0x2b2f38],
  vay: ['Gales', 'Windriders V', 0x16908a, 0xe6e9ee],
  ham: ['Coldiron', 'Cold Iron X', 0x6f8430, 0x59606c],
  tra: ['Nightcaps', 'Moonless XIX', 0xc42f78, 0xd9d3f0],
  ang: ['Redwings', 'Bloodwing IX', 0xe0402f, 0xf0c64a],
  sal: ['Anvils', 'Anvilfire XVIII', 0x2f9a3c, 0xf07a1f],
  car: ['Deepjaws', 'Abyss Sharks', 0x7d93a8, 0x14566b],
  min: ['Mazeherd', 'Horns of the Maze', 0xb06a2c, 0x5a2f1c],
  dea: ['Vigils', 'Black Vigil', 0x3a4152, 0xb9c3cf],
  gre: ['Silvers', 'Silver Order 666', 0xc9d3dc, 0x8a1f2b],
  cri: ['Redhands', 'One Red Hand', 0x27388c, 0xc8302f],
  rav: ['Keepsakes', 'Relic Crows', 0x741826, 0xe8dfc6],
};
export const legionOf = id => id.split('.')[0];
export const peopleOf = legion => Object.keys(NAMES[legion]).map(h => h == 'soldier' ? legion : `${legion}.${h}`);
export const legionName = id => LEGIONS[legionOf(id)][0];
export const legionFullName = id => LEGIONS[legionOf(id)][1];
export const personNames = id => {
  const [legion, role = 'soldier'] = id.split('.');
  return NAMES[legion][role];
};
export const personName = id => personNames(id)[0];

const lab = c => {
  const [r, g, b] = [c >> 16, c >> 8 & 255, c & 255].map(x => (x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  const [l, m, s] = [.4122 * r + .5363 * g + .0515 * b, .2119 * r + .6807 * g + .1074 * b, .0883 * r + .2817 * g + .6300 * b].map(Math.cbrt);
  return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
};
const apart = (a, b) => Math.hypot(...lab(a).map((x, i) => x - lab(b)[i]));
const SPARE = [0x1f5cc4, 0xd99e1e, 0xa8232c, 0x2f9a3c, 0xe6e2d6, 0x6236b4, 0xf07a1f, 0x16908a, 0xc42f78];
export const seatColors = team => {
  const pairs = team.map(id => LEGIONS[legionOf(id)].slice(2)), far = (c, got) => Math.min(9, ...got.map(g => apart(c, g)));
  const best = (got, limit) => got.length == team.length ? [0, got] : pairs[got.length].reduce((top, c, second) => {
    const next = far(c, got) > limit && best([...got, c], limit);
    const cost = next && next[0] + second * (got.length ? 1 : 9);
    return next && (!top || cost < top[0]) ? [cost, next[1]] : top;
  }, null);
  return (best([], .14) ?? best([], .13))?.[1] ?? pairs.reduce((got, own) => {
    const free = [...own, ...SPARE];
    return [...got, free.find(c => far(c, got) > .14) ?? free.sort((a, b) => far(b, got) - far(a, got))[0]];
  }, []);
};

export const NAMES = {
  chu: {
    soldier: ['Stripe', 'Cobalt Brother', ''],
    fists: ['Knucks', 'Lord Octavar', 'Lord of Gauntlets'],
    captain: ['Toll', 'Captain Tollgrave', 'Captain of the Second'],
    seer: ['Vanny', 'Seer Vantoris', 'Seer of the Swarm'],
    champion: ['Laurel', 'Decivar', 'The Laurel Blade'],
  },
  neo: {
    soldier: ['Sworn', 'Sworn Crusader', ''],
    marshal: ['Hoch', 'Marshal Hochgar', 'Never Retreats'],
    priest: ['Wolfe', 'Father Wolfram', 'Last at the Temple'],
    duellist: ['Links', 'Morvane', 'The Chained Sword'],
    champion: ['Aldie', 'Ser Aldric', 'The Chosen Blade'],
  },
  den: {
    soldier: ['Hush', 'Secret Keeper', ''],
    master: ['Sarry', 'Master Sarrough', 'Lord of Broken Stone'],
    hunter: ['Mal', 'Brother Malthus', 'Hunter of the Lost'],
    priest: ['Briar', 'Father Thorn', 'The Confessor'],
    lord: ['Snooze', 'Old Leonhart', 'The Woken Lion'],
    champion: ['Percy', 'Ser Percivane', 'White-Wing Knight'],
  },
  lao: {
    soldier: ['Yip', 'Fang Brother', ''],
    king: ['Old Fang', 'Hrothvar', 'Greybeard Wolf King'],
    runner: ['Dash', 'Skarn', 'The Young Fury'],
    storm: ['Rumble', 'Eldrun', 'Rune of Storms'],
    vanguard: ['Howler', 'Ulfgast', 'The Cursed Howl'],
    bulwark: ['Haldy', 'Haldrek', 'Shield of the Hearth'],
  },
  sun: {
    soldier: ['Brick', 'Wall Brother', ''],
    hammer: ['Bonk', 'Captain Orsen', 'Thousand-Year Hammer'],
    gauntlet: ['Varg', 'Captain Varga', 'Siege Gauntlet'],
    builder: ['Mason', 'Lord Steinmark', 'Builder of the Palace'],
    gunner: ['Tuft', 'Sergeant Hale', 'Gunner on the Wall'],
  },
  vay: {
    soldier: ['Gust', 'Wind Brother', ''],
    hunter: ['Tem', 'Temur Khan', 'Khan of the Hunt'],
    rider: ['Jolt', 'Jochai', 'Thunder Rider'],
    seer: ['Whistle', 'Erdeni', 'Caller of Gales'],
    jumper: ['Kite', 'Batukan', 'The Falling Glaive'],
  },
  ham: {
    soldier: ['Rivet', 'Iron Brother', ''],
    smith: ['Kes', 'Father Kessel', 'Scorner of Flesh'],
    warden: ['Cogsy', 'Warden Rho', 'Keeper of Machines'],
    hands: ['Sterling', 'Valdane', 'Hands of Living Silver'],
    champion: ['Sid', 'Sidrek', 'The Cogblade'],
  },
  tra: {
    soldier: ['Wink', 'Moonless Brother', ''],
    claws: ['Mews', 'Captain Nyx', 'Claws in the Dark'],
    shade: ['Hoot', 'Whisper', 'The Unseen'],
    wings: ['Moth', 'Noctane', 'The Vanished Lord'],
    champion: ['Vey', 'Soren Vey', 'The Silent Cut'],
  },
  ang: {
    soldier: ['Rouge', 'Red Wing Brother', ''],
    mask: ['Gilt', 'Seravio', 'Mask of the Ages'],
    seer: ['Sip', 'Count Vermeil', 'Master of the Thirst'],
    axe: ['Mercy', 'Father Moravec', 'Axe of Last Mercy'],
    guard: ['Gleam', 'Gildwing Guard', 'Wings of the Throne'],
    herald: ['Halo', 'The Nameless Angel', 'Comes When All Is Lost'],
  },
  sal: {
    soldier: ['Cinder', 'Ember Brother', ''],
    spear: ['Niner', "N'Kosa", 'Seeker of the Nine'],
    captain: ['Karo', 'Captain Okarro', 'The Drakefire'],
    smith: ['Obie', 'Old Obadai', 'Father of Anvils'],
    sniper: ['Still', 'Kasimu', 'The Patient Drake'],
    heavy: ['Big Zee', 'Big Zuberi', 'Cleansing Flame'],
  },
  car: {
    soldier: ['Fin', 'Silent Shark', ''],
    claws: ['Chomp', 'Tangaro', 'The Grinding Maw'],
  },
  min: {
    soldier: ['Bronze', 'Bronze Horn', ''],
    spear: ['Kret', 'Lord Kretan', 'Lord of the Maze'],
    priest: ['Ix', 'Father Ixion', 'The Unforgiving'],
    walker: ['Knock', 'Karnholt', 'The Walking Tomb'],
  },
  dea: {
    soldier: ['Scout', 'Alien Hunter', ''],
    captain: ['Rook', 'Captain Rourke', 'Captain of the Vigil'],
    breaker: ['Dents', 'Big Dunmore', 'Hull Breaker'],
    shield: ['Bulk', 'Brother Aegar', 'Shield Against Many'],
  },
  gre: {
    soldier: ['Shine', 'Silver Knight', ''],
    keeper: ['Hex', 'Ser Galwen', 'Cursed Sword Keeper'],
    hammer: ['Vale', 'Master Vale', 'The Banishing Hammer'],
    wanderer: ['Drift', 'Ser Tristane', 'Lost in the Rift'],
  },
  cri: {
    soldier: ['Lefty', 'Red Hand Brother', ''],
    fist: ['Steb', 'Lord Esteban', 'Lord of Fallen Walls'],
    seer: ['Ash', 'Brother Cenizo', 'Reader of Ashes'],
    captain: ['Last Man', 'Captain Ruiz', 'Last One Standing'],
  },
  rav: {
    soldier: ['Yoink', 'Relic Borrower', ''],
    hammer: ['Corvy', 'Captain Corvell', 'Hammer of the Oath'],
  },
};

export const FOES = {
  sprouts: ['Weeds', 'The Greenskin Mob', ''],
  bugs: ['Nibblers', 'The Devouring Swarm', ''],
  bones: ['Rattlers', 'The Tomb Dynasty', ''],
  sulkers: ['Grudges', 'The Oathbroken', ''],
};
