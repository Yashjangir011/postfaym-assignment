"use strict";

const { Sequence } = require("../utils/sequence");
const { nowIso } = require("../utils/time");

class InMemoryStore {
  constructor() {
    this.users = new Map();
    this.brands = new Map();
    this.sales = new Map();
    this.wallets = new Map();
    this.advancePayouts = new Map();
    this.finalSettlements = new Map();
    this.withdrawals = new Map();
    this.ledger = [];

    this.saleSeq = new Sequence("sale");
    this.advanceSeq = new Sequence("adv");
    this.settlementSeq = new Sequence("set");
    this.withdrawalSeq = new Sequence("wd");
    this.ledgerSeq = new Sequence("txn");
  }

  ensureWallet(userId) {
    if (!this.wallets.has(userId)) {
      this.wallets.set(userId, {
        userId,
        availableMinor: 0,
        lockedMinor: 0,
        lastWithdrawalRequestedAt: null,
      });
    }

    return this.wallets.get(userId);
  }

  addLedgerEntry({
    userId,
    type,
    referenceType,
    referenceId,
    amountMinor,
    balanceAfterMinor,
    note,
  }) {
    const entry = {
      id: this.ledgerSeq.next(),
      userId,
      type,
      referenceType,
      referenceId,
      amountMinor,
      balanceAfterMinor,
      note,
      createdAt: nowIso(),
    };

    this.ledger.push(entry);
    return entry;
  }
}

module.exports = {
  InMemoryStore,
};
