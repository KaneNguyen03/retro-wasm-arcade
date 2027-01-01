"use strict";

const ONE = { part: 1, parts: 1 };

function readPart(text) {
  const [, part, parts] = (/^([1-9]\d?)\/([1-9]\d?)$/.exec(text) || []).map(Number);
  return part <= parts ? { part, parts } : null;
}

function share(games, { part, parts }) {
  return { games: games.filter((_, place) => place % parts === part - 1), home: part === parts };
}

module.exports = { ONE, readPart, share };
