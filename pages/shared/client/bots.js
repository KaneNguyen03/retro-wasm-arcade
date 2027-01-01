import { DUEL } from './charms.js';
import { ANY, ROLLS } from './rules.js';

export const bots = ({ rules, page, random }) => ({
  roll: n => rules.X.roll(n),
  depart: to => rules.X.depart(to),
  decide: choice => rules.X.decide(...choice),
  dice: list => list.map(() => [1 + random(6), 1 + random(6)]),
  flight: s => page.isMe(s.turn) ? page.unless(page.askFlight(s), ANY) : ANY,
  async toss(s, id, ask) {
    if (page.isMe(s.turn)) await page.unless(ask());
    page.check(id);
    return random(ROLLS);
  },
  async choice(s, L, id) {
    const bot = () => rules.X.bot();
    let choice;
    if (page.isMe(s.turn)) choice = await page.unless(page.choose(s, L)) ?? [bot(), ANY, ANY];
    else {
      choice = [bot(), ANY, ANY];
      await page.showChoice(s, L, choice[0], id);
    }
    page.check(id);
    if (choice[0] == DUEL) {
      const draw = () => 1 + random(3), pick = seat => page.isMe(seat) ? page.unless(page.askPick(s, seat), 0) : 0;
      const mine = choice[1] <= 3 ? choice[1] : await pick(s.turn), theirs = await pick(s.duel);
      page.check(id);
      return [DUEL, mine || draw(), theirs || draw(), random(2)];
    }
    const due = rules.dues(...choice);
    return [...choice, due && page.isMe(due.seat) ? await page.unless(page.selling(due), 0) : 0];
  },
});
