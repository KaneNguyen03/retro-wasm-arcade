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
    const due = rules.dues(...choice);
    return [...choice, due && page.isMe(due.seat) ? await page.unless(page.selling(due), 0) : 0];
  },
});
