"use strict";

function toMinorUnits(amount) {
  if (
    typeof amount !== "number" ||
    Number.isNaN(amount) ||
    !Number.isFinite(amount)
  ) {
    throw new Error("Amount must be a finite number");
  }

  return Math.round(amount * 100);
}

function fromMinorUnits(amountMinor) {
  return (amountMinor / 100).toFixed(2);
}

function percentageOf(amountMinor, percentage) {
  return Math.round((amountMinor * percentage) / 100);
}

module.exports = {
  toMinorUnits,
  fromMinorUnits,
  percentageOf,
};
