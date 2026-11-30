// miniquad plugin: plays the clips that src/sound.rs synthesises, with Web Audio.
// Rust side: src/sound.rs.
//
// The wasm hands over the effects at start-up (mono float samples) and the
// music loop a few frames after audio is unlocked, then asks for plays by
// clip id. Browsers only let a page make sound after the player has
// interacted with it, so the AudioContext is created, and resumed, inside the
// event handler of a click, tap or key press itself, never later in a frame
// (iOS Safari only honours resume() there, and only for touchend and click).
// Every such event tries again while the context is not running. Until it
// runs, or if it never does, plays are dropped and the game goes on silent.
//
// `window.arcadeAudio` reports what happened, for the browser check:
//   state    "locked" until the first gesture, then the AudioContext state
//            ("running", "suspended", ...), or "unsupported"
//   played   effects started so far
//   effects  effects are on
//   music    the music loop is on (it plays once the context runs)
//   playing  the music loop is playing now (built, unlocked and switched on)
//   hushed   the music is faded down because a card table is on screen
(function () {
  "use strict";
  // Effects at once; more are dropped. Keeps a burst from clipping.
  var MAX_VOICES = 10;
  var EFFECTS_GAIN = 0.55;
  var MUSIC_GAIN = 0.32;
  // Seconds the music takes to fade down at a card table, or back up.
  var HUSH_FADE = 0.15;

  var status = { state: "locked", played: 0, effects: true, music: false, playing: false, hushed: false };
  var ctx = null;
  var effectsBus = null;
  var musicBus = null;
  var clips = [];
  var voices = 0;
  var musicId = -1;
  var musicNode = null;

  function buffer(id) {
    var clip = clips[id];
    if (!clip) {
      return null;
    }
    if (!clip.buffer) {
      clip.buffer = ctx.createBuffer(1, clip.samples.length, clip.rate);
      clip.buffer.getChannelData(0).set(clip.samples);
    }
    return clip.buffer;
  }

  function running() {
    return ctx !== null && ctx.state === "running";
  }

  // Starts or stops the loop to match the setting.
  function syncMusic() {
    var want = status.music && running() && clips[musicId];
    if (want && !musicNode) {
      musicNode = ctx.createBufferSource();
      musicNode.buffer = buffer(musicId);
      musicNode.loop = true;
      musicNode.connect(musicBus);
      musicNode.start(0);
    } else if (!want && musicNode) {
      try {
        musicNode.stop();
      } catch (e) {
        /* already stopped */
      }
      musicNode.disconnect();
      musicNode = null;
    }
  }

  function refresh() {
    status.state = ctx ? ctx.state : status.state;
    syncMusic();
    status.playing = musicNode !== null;
  }

  // Runs inside a user gesture: the only place a browser lets audio start.
  function unlock() {
    if (running()) {
      return;
    }
    if (!ctx) {
      var Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) {
        status.state = "unsupported";
        return;
      }
      try {
        ctx = new Context();
      } catch (e) {
        status.state = "unsupported";
        return;
      }
      effectsBus = ctx.createGain();
      effectsBus.gain.value = EFFECTS_GAIN;
      effectsBus.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = status.hushed ? 0 : MUSIC_GAIN;
      musicBus.connect(ctx.destination);
      ctx.onstatechange = refresh;
    }
    try {
      // iOS Safari unlocks only once something has played in a gesture.
      var blank = ctx.createBufferSource();
      blank.buffer = ctx.createBuffer(1, 1, 22050);
      blank.connect(ctx.destination);
      blank.start(0);
      if (ctx.resume) {
        ctx.resume().then(refresh, refresh);
      }
    } catch (e) {
      /* stays suspended: the game plays on without sound */
    }
    refresh();
  }

  ["pointerdown", "mousedown", "touchend", "click", "keydown"].forEach(function (type) {
    window.addEventListener(type, unlock, true);
  });
  // Stop the music in a hidden tab; the next gesture or showing it resumes.
  document.addEventListener("visibilitychange", function () {
    if (!ctx) {
      return;
    }
    if (document.hidden) {
      ctx.suspend().then(refresh, function () {});
    } else {
      ctx.resume().then(refresh, function () {});
    }
  });

  function register_plugin(importObject) {
    importObject.env.arcade_audio_load = function (id, ptr, len, rate) {
      // Copy: the wasm frees its buffer, and its memory may move.
      var samples = new Float32Array(wasm_memory.buffer, ptr, len).slice();
      clips[id] = { samples: samples, rate: rate, buffer: null };
      if (id === musicId && ctx) {
        refresh();
      }
    };
    // 1 once the AudioContext runs: the wasm then builds the music loop.
    importObject.env.arcade_audio_unlocked = function () {
      return running() ? 1 : 0;
    };
    importObject.env.arcade_audio_play = function (id, volume, rate) {
      if (!status.effects || !running() || voices >= MAX_VOICES) {
        return;
      }
      var data = buffer(id);
      if (!data) {
        return;
      }
      var source = ctx.createBufferSource();
      source.buffer = data;
      source.playbackRate.value = rate;
      var gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(gain);
      gain.connect(effectsBus);
      voices += 1;
      source.onended = function () {
        voices -= 1;
        gain.disconnect();
      };
      source.start(0);
      status.played += 1;
    };
    importObject.env.arcade_audio_hush = function (on) {
      status.hushed = on !== 0;
      if (musicBus) {
        musicBus.gain.setTargetAtTime(status.hushed ? 0 : MUSIC_GAIN, ctx.currentTime, HUSH_FADE);
      }
    };
    importObject.env.arcade_audio_setting = function (effects, music, id) {
      status.effects = effects !== 0;
      status.music = music !== 0;
      musicId = id;
      if (ctx) {
        refresh();
      }
    };
  }

  window.arcadeAudio = status;
  // `name` and `version` let gl.js check this file against the crate: the wasm
  // exports `arcade_audio_crate_version` (src/sound.rs) with the same number.
  miniquad_add_plugin({ register_plugin: register_plugin, name: "arcade_audio", version: 2 });
})();
