import { online } from './online.js';
import { record } from './record.js';

const TICK = 250, LAST_MINUTES = 120, BACK_GAP = 3_000;
const WHY = {
  4001: 'replaced', 4002: 'closed', 4003: 'signedout', 4004: 'removed', 4005: 'daily', 4006: 'full', 4007: 'daily', 4008: 'rate',
  bad_game: 'off', switched_off: 'off', bad_mode: 'off', unknown_room: 'nocode', wrong_game: 'nocode', table_full: 'roomfull', room_full: 'roomfull', removed: 'removed', seat_lost: 'seatlost',
  daily_hands: 'daily', daily_limit: 'full', guest_share: 'daily', tables_full: 'full', rate_limited: 'rate', too_many_tables: 'toomany', too_many_rooms: 'toomany', unreachable: 'unreachable', busy: 'unreachable',
};
const ABORTED = { rules_changed: 'ruleschanged', rules_error: 'ruleserror', abandoned: 'abandoned', tables_full: 'full', game_removed: 'gameremoved', too_long: 'toolong' };
export const whyKey = code => 'e' + (Object.hasOwn(WHY, code) ? WHY[code] : 'other');
export const abortKey = reason => 'e' + (Object.hasOwn(ABORTED, reason) ? ABORTED[reason] : 'other');

export const friends = ({ $, el, mode, t, cue, lang, nick, version, front, interrupt, time, play, stop }) => {
  const net = window.arcadeTables, allowed = !!window.arcadeNet?.board, game = record();
  let state = null, heardAt = 0, view = '', drawn = '', launched = 0, prompted = 0, asking = false, quiet = false, sending = false, timer = 0, askedBack = -Infinity, spent = 0;
  const vi = () => lang() == 'vi' ? 1 : 0;
  const query = (more = {}) => {
    const kept = new URLSearchParams(location.search), api = kept.get('api');
    return '?' + new URLSearchParams({ lang: lang(), ...(api ? { api } : {}), ...(kept.get('perf') == '1' ? { perf: 1 } : {}), ...more });
  };
  const chooser = () => '../board/' + query();

  const note = text => {
    const e = $('#net');
    if (e.textContent != text) e.textContent = text;
    e.hidden = !text;
  };
  const button = (key, text, act, kind = 'plain') => {
    const b = el('button', kind, text);
    b.dataset.k = key;
    b.onclick = () => { cue('tap'); act(b); };
    return b;
  };
  const draw = (name, key, parts) => {
    const box = $('#room'), now = name + key;
    view = document.body.dataset.room = name;
    $('#start').inert = $('#tools').inert = true;
    if (drawn == now && !box.hidden) return;
    const focus = drawn.startsWith(name) && document.activeElement?.closest('#room') && document.activeElement.dataset.k;
    drawn = now;
    const panel = el('div', 'panel');
    panel.append(...parts());
    box.replaceChildren(panel);
    box.hidden = false;
    const at = focus && box.querySelector(`[data-k="${focus}"]:not(:disabled)`);
    (at || box.querySelector('button.big:not(:disabled)') || box.querySelector('button:not(:disabled)')).focus({ preventScroll: true });
  };
  const hide = () => {
    $('#room').hidden = true;
    drawn = '';
    $('#start').inert = $('#tools').inert = false;
    if (view != 'play') document.body.dataset.room = view = '';
  };
  const close = () => {
    hide();
    if ($('#start').hidden) front();
    $('#friends').focus({ preventScroll: true });
  };

  const menu = () => draw('menu', lang(), () => [
    el('h1', '', t('friends')), el('p', '', t('friendsw')),
    button('create', t('create'), () => start(2, 'board:' + mode), 'big'),
    button('code', t('entercode'), code),
    button('back', t('goback'), close),
  ]);
  const gone = () => { net.leave(); off(); };
  const say = (key, retry, label = 'tryagain') => {
    if (launched) stop();
    launched = 0;
    view = '';
    note('');
    const shut = key == 'eoff';
    draw('message', key, () => [
      el('h1', '', t(key)[0]), el('p', '', t(key)[1]),
      ...(key == 'eoldpage' ? [button('reload', t('reload'), () => location.reload(), 'big')] : []),
      ...(retry ? [button('retry', t(label), retry, 'big')] : []),
      ...(shut ? [] : [button('menu', t('friends'), () => { gone(); menu(); }, retry || key == 'eoldpage' ? 'plain' : 'big')]),
      button('boards', t('toboards'), () => api.leave(), shut ? 'big' : 'plain'),
    ]);
  };
  const busy = key => draw('busy', key, () => [el('h1', '', t(key)), button('cancel', t('cancel'), () => { gone(); menu(); })]);

  const on = () => { clearInterval(timer); timer = setInterval(tick, TICK); };
  const off = () => { clearInterval(timer); asking = quiet = false; state = null; launched = 0; note(''); };
  const start = (kind, arg, unseen = false) => {
    off();
    quiet = unseen;
    if (!quiet) busy(kind == 2 ? 'opening' : 'joining');
    net.listen(heard, nick(), kind == 3);
    net.join(kind, arg);
    on();
  };
  const code = () => {
    off();
    net.listen(heard, nick());
    asking = true;
    prompted = net.prompt() >> 2;
    net.enterCode(vi());
    on();
  };

  const seats = () => state.seats.map((x, i) => {
    const row = el('li', x.kind == 'empty' ? 'free' : ''), host = state.host && state.phase == 'waiting';
    row.append(el('b', '', x.kind == 'empty' ? t('freeseat') : x.name));
    const tags = [i == state.you && t('you'), x.host && t('hostis'), x.kind == 'bot' && t('bot'), x.kind == 'human' && !x.connected && t('offline'), x.next && t('comes', x.next)].filter(Boolean);
    if (tags.length) row.append(el('span', '', tags.join(' · ')));
    if (host && x.kind == 'empty') row.append(button('bot' + i, t('addbot'), () => net.send({ t: 'seat', seat: i, bot: 0 }), 'small'));
    if (host && x.kind == 'bot') row.append(button('bot' + i, t('nobot'), () => net.send({ t: 'seat', seat: i, bot: -1 }), 'small'));
    return row;
  });
  const waiting = () => {
    const here = state.seats.filter(x => x.kind != 'empty').length, { code: room, host, phase, you } = state, busyRoom = phase != 'waiting';
    const key = JSON.stringify([lang(), room, host, phase, you, state.waiting, state.seats]);
    draw('wait', key, () => {
      const list = el('ul', 'sit'), big = el('output', 'code', room);
      big.setAttribute('aria-label', t('roomcode', [...room].join(' ')));
      list.append(...seats());
      return [
        el('h1', '', t('yourroom')), big, el('p', 'sharew', t('sharew')),
        button('share', t('share'), () => net.share(vi())),
        list,
        busyRoom ? el('p', 'hint', t('inplay')) : here < 2 ? el('p', 'hint', t('needtwo')) : host ? '' : el('p', 'hint', t('hoststarts')),
        ...(host && !busyRoom ? [Object.assign(button('start', t('startgame'), b => { b.disabled = true; net.send({ t: 'start' }); setTimeout(() => { b.disabled = false; }, 3_000); }, 'big'), { disabled: here < 2 })] : []),
        el('p', 'soon'),
        button('leave', t('leaveroom'), () => api.leave()),
      ];
    });
  };

  const launch = () => {
    const { n } = state.hand;
    launched = n;
    $('#end').hidden = true;
    hide();
    document.body.dataset.room = view = 'play';
    play({
      state,
      moves: online({ game, send: net.send, sending: v => { sending = v; tick(); } }),
      ready: rules => {
        game.restart();
        if (game.behind() > 2) while (game.behind()) game.next(rules.X);
      },
    });
  };
  const heard = msg => {
    if (msg.t == 'refused') {
      if (msg.for == 'board') game.refused(msg.reason);
      if (msg.for == 'back' && msg.reason == 'spent') spent = launched;
      return;
    }
    if (msg.t != 'state' || msg.game != 'board') return;
    if (msg.rules != version()) { if (launched) stop(); off(); say('eoldpage'); return; }
    if (msg.mode != mode) {
      clearInterval(timer);
      if (ARCADE_PROTO.BOARD_MODES.includes(msg.mode)) location.replace(`../${msg.mode}/${query({ friends: 1 })}`);
      return;
    }
    const was = state;
    state = msg;
    heardAt = performance.now();
    quiet = false;
    if (!isAway()) spent = 0;
    if (!was) history.replaceState(null, '', location.pathname + query());
    const { hand, result, phase, you } = msg, dealt = hand && you >= 0 && hand.seated >>> you & 1;
    if (result?.aborted) { game.ended = null; if (launched || view == 'message') say(abortKey(result.aborted), () => { net.send({ t: 'again' }); waiting(); }, 'again'); else waiting(); return; }
    if (dealt) {
      const more = game.take(msg);
      if (launched != hand.n) launch();
      else if (more) interrupt();
      return;
    }
    if (you < 0 && msg.waiting < 0) { const played = launched; if (played) stop(); gone(); say(!played ? 'eseatlost' : msg.seats.some(x => x.kind == 'human') ? 'eputout' : 'eabandoned'); return; }
    if (launched) { stop(); launched = 0; view = ''; front(); }
    waiting();
  };

  const isAway = () => view == 'play' && state?.phase == 'playing' && state.seats[state.you]?.away;
  const back = () => {
    if (!isAway() || spent == launched || performance.now() - askedBack < BACK_GAP) return;
    askedBack = performance.now();
    net.send({ t: 'back' });
  };
  const tick = () => {
    if (asking) {
      const asked = net.prompt();
      if (asked >> 2 == prompted || (asked & 3) == 3) return;
      asking = false;
      if ((asked & 3) == 1) busy('joining');
      else clearInterval(timer);
      return;
    }
    const status = net.status();
    if (status == 5) {
      const why = net.error(), table = why == 'unreachable' && state && net.table(), silent = quiet;
      if (!silent && why != 'no_name') say(whyKey(why), table ? () => { busy('joining'); net.join(4, table); on(); } : whyKey(why) == 'enocode' ? code : null);
      off();
      if (!silent && why == 'no_name') menu();
      return;
    }
    const now = performance.now(), playing = view == 'play' && state?.hand && state.phase == 'playing';
    if (playing) time(game.turn, Math.ceil(game.left() / 1000), sending);
    else if (view == 'play') time(-1, 0, false);
    const whole = playing ? Math.max(0, Math.ceil((state.hand.gameLeft - (now - heardAt)) / 1000)) : Infinity;
    const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    note(quiet ? '' : status == 4 ? t('reconnecting') : sending ? t('sendingstep') : isAway() ? t(spent == launched ? 'awayout' : 'awaytap') : whole <= LAST_MINUTES ? t('lastminutes', clock(whole)) : '');
    const soon = state?.startsIn == null ? 0 : Math.max(0, Math.ceil((state.startsIn - (now - heardAt)) / 1000));
    const line = $('#room .soon');
    if (view == 'wait' && line) line.textContent = state.phase == 'waiting' && state.seats.filter(x => x.kind != 'empty').length > 1 ? t('startsin', clock(soon)) : '';
    const next = view == 'play' && state?.phase == 'results' && state.seats.filter(x => x.kind != 'empty').length > 1;
    $('#enext').hidden = !next;
    if (next) $('#enext').textContent = t('nextin', clock(soon));
  };

  const api = {
    known: () => window.arcadeDevice?.nickname() ?? '',
    front() {
      $('#friends').hidden = !allowed;
      $('#friends').textContent = t('friends');
    },
    again() {
      net.send({ t: 'again' });
      $('#again').disabled = true;
      $('#again').textContent = t('waitagain');
      $('#eleave').focus({ preventScroll: true });
      tick();
    },
    solo() { if (quiet) gone(); },
    leave() {
      gone();
      setTimeout(() => location.assign(chooser()), 150);
    },
    open(asked) {
      if (!net || asked.get('go') == '1') return;
      net.listen(heard, nick());
      const linked = net.linked(), kept = net.stored();
      if (linked && !allowed) say('eoff');
      else if (linked) start(3, 'board:' + linked);
      else if (allowed && kept && (asked.has('friends') || kept.mode == mode)) start(4, kept.table, !asked.has('friends'));
      else if (allowed && asked.has('friends')) menu();
    },
  };
  $('#friends').onclick = () => { cue('tap'); menu(); };
  addEventListener('pointerdown', back, true);
  addEventListener('keydown', back, true);
  addEventListener('keydown', e => { if (e.key == 'Escape' && view == 'menu' && !document.querySelector('#arcade-sheet')) close(); });
  return api;
};
