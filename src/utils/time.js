"use strict";

const DAY_MS = 24 * 60 * 60 * 1000;

function nowIso() {
  return new Date().toISOString();
}

module.exports = {
  DAY_MS,
  nowIso,
};
