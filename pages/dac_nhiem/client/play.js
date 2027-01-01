import { boot } from '../../shared/client/play.js';
import { maps, model, props, specialVi, worlds } from '../../shared/client/town/town.js';
import { operator } from './figures.js';
import * as names from './names.js';
import { TEXT } from './text.js';

document.body.style.setProperty('--face-at', '16%');

await boot({
  mode: 'dac_nhiem',
  saved: 'retro-wasm-arcade:dac_nhiem.',
  defaultPerson: 'sea.nhai',
  maps,
  worlds,
  specialVi,
  props,
  build: (id, px) => operator(names.unitOf(id), px),
  model,
  names,
  text: TEXT,
});
