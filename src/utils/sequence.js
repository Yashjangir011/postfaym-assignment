"use strict";

class Sequence {
  constructor(prefix) {
    this.prefix = prefix;
    this.value = 0;
  }

  next() {
    this.value += 1;
    return `${this.prefix}_${this.value}`;
  }
}

module.exports = {
  Sequence,
};
