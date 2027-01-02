import { opened } from './record.js';
import { ANY } from './rules.js';

const FAR = 6, SHORT = 8_000;

export const online = ({ game, send, sending }) => ({ rules, page }) => {
  const { X } = rules;
  const come = () => game.behind() > 0;

  const sent = async (step, id) => {
    const ply = game.done;
    sending(true);
    try {
      for (;;) {
        for (let ms; (ms = game.wait()) > 0 && !come();) await game.changed(ms);
        page.check(id);
        if (come() || game.ended) return;
        send({ t: 'board', hand: game.n, ply, step });
        const why = await game.answer();
        page.check(id);
        if (come() || game.ended || why == 'bad_input' || why == 'not_your_turn') return;
        if (why != 'late') await game.changed(1_500);
      }
    } finally { sending(false); }
  };

  const arrive = async (s, id, question) => {
    while (!come()) {
      if (game.ended) page.end(game.ended);
      if (page.isMe(s.turn)) {
        const step = await page.unless(question());
        page.check(id);
        if (step !== undefined && !come() && !game.ended) await sent(step, id);
      } else await game.changed();
      page.check(id);
    }
    const forced = game.forced.delete(game.done);
    if (forced) page.late(s.turn);
    page.hurry(Math.min(4, game.behind() + (page.isMe(s.turn) ? 0 : 1)));
    return { ...opened(game.steps[game.done]), forced };
  };

  const next = () => game.next(X);
  return {
    roll: next,
    depart: next,
    decide: next,
    skip() {
      const mine = page.isMe(game.turn) && game.left() < SHORT && game.behind() > 1;
      if (game.behind() < FAR && !mine) return false;
      while (come()) next();
      return true;
    },
    async flight(s, id) {
      const { choice, target } = await arrive(s, id, async () => {
        const to = await page.askFlight(s);
        return to < 0 ? 0 : X.step(5, to, ANY, 0);
      });
      return choice ? Math.max(target, 0) : -1;
    },
    async toss(s, id, ask) {
      await arrive(s, id, async () => { await ask(); return 0; });
      return game.chances[game.used];
    },
    async choice(s, L, id) {
      const { choice, target, forced } = await arrive(s, id, async () => {
        const picked = await page.choose(s, L), due = s.card < 0 && rules.dues(...picked);
        return X.step(...picked, due && page.isMe(due.seat) ? await page.selling(due) >>> 0 : 0);
      });
      if (!page.isMe(s.turn) || forced) await page.showChoice(s, L, choice, id);
      return [choice, target < 0 ? ANY : target, ANY, 0];
    },
  };
};
