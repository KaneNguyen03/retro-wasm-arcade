import { boot } from '../../shared/client/play.js';
import { maps, model, props, specialVi, worlds } from '../../shared/client/town/town.js';
import { build } from './figure.js';
import * as names from './names.js';
import { TEXT } from './text.js';

await boot({
  mode: 'pho_nghe',
  saved: 'retro-wasm-arcade:pho_nghe.',
  defaultPerson: 'bake.nep',
  maps,
  worlds,
  specialVi,
  props,
  build,
  model,
  names,
  text: TEXT,
});
