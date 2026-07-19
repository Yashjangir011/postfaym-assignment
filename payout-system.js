"use strict";

const { demo } = require("./examples/demo");
const {
  PayoutSystem,
  InMemoryStore,
  toMinorUnits,
  fromMinorUnits,
  percentageOf,
  DAY_MS,
  nowIso,
} = require("./src");

if (require.main === module) {
  demo();
}

module.exports = {
  PayoutSystem,
  InMemoryStore,
  toMinorUnits,
  fromMinorUnits,
  percentageOf,
  DAY_MS,
  nowIso,
  demo,
};
