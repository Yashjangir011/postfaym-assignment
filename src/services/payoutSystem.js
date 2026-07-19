"use strict";

const { DAY_MS, nowIso } = require("../utils/time");
const {
  toMinorUnits,
  fromMinorUnits,
  percentageOf,
} = require("../utils/money");
const { InMemoryStore } = require("../store/inMemoryStore");

class PayoutSystem {
  constructor(store = new InMemoryStore()) {
    this.store = store;
  }

  createUser(userId) {
    if (!this.store.users.has(userId)) {
      this.store.users.set(userId, { userId, createdAt: nowIso() });
      this.store.ensureWallet(userId);
    }

    return this.store.users.get(userId);
  }

  createBrand(brandId) {
    if (!this.store.brands.has(brandId)) {
      this.store.brands.set(brandId, { brandId, createdAt: nowIso() });
    }

    return this.store.brands.get(brandId);
  }

  createSale({ userId, brandId, earningRupees, status = "pending" }) {
    if (!this.store.users.has(userId)) {
      this.createUser(userId);
    }

    if (!this.store.brands.has(brandId)) {
      this.createBrand(brandId);
    }

    const sale = {
      saleId: this.store.saleSeq.next(),
      userId,
      brandId,
      earningMinor: toMinorUnits(earningRupees),
      status,
      advancePayoutId: null,
      advancePaidMinor: 0,
      settledStatus: null,
      settledNetMinor: 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };

    this.store.sales.set(sale.saleId, sale);
    return sale;
  }

  runAdvancePayoutJob() {
    const results = [];

    for (const sale of this.store.sales.values()) {
      if (sale.status !== "pending" || sale.advancePayoutId) {
        continue;
      }

      const amountMinor = percentageOf(sale.earningMinor, 10);
      const wallet = this.store.ensureWallet(sale.userId);
      wallet.availableMinor += amountMinor;

      const advancePayout = {
        advancePayoutId: this.store.advanceSeq.next(),
        saleId: sale.saleId,
        userId: sale.userId,
        amountMinor,
        status: "transferred",
        transferredAt: nowIso(),
      };

      sale.advancePayoutId = advancePayout.advancePayoutId;
      sale.advancePaidMinor = amountMinor;

      this.store.advancePayouts.set(
        advancePayout.advancePayoutId,
        advancePayout,
      );
      this.store.addLedgerEntry({
        userId: sale.userId,
        type: "credit",
        referenceType: "advance_payout",
        referenceId: advancePayout.advancePayoutId,
        amountMinor,
        balanceAfterMinor: wallet.availableMinor,
        note: `Advance payout for sale ${sale.saleId}`,
      });

      results.push(advancePayout);
    }

    return results;
  }

  reconcileSale(saleId, newStatus) {
    if (!["approved", "rejected"].includes(newStatus)) {
      throw new Error("Sale status must be approved or rejected");
    }

    const sale = this.store.sales.get(saleId);
    if (!sale) {
      throw new Error(`Sale not found: ${saleId}`);
    }

    const wallet = this.store.ensureWallet(sale.userId);
    const desiredNetMinor =
      newStatus === "approved"
        ? sale.earningMinor - sale.advancePaidMinor
        : -sale.advancePaidMinor;

    const deltaMinor = desiredNetMinor - sale.settledNetMinor;

    if (deltaMinor !== 0) {
      wallet.availableMinor += deltaMinor;

      this.store.addLedgerEntry({
        userId: sale.userId,
        type: deltaMinor >= 0 ? "credit" : "debit",
        referenceType: "final_settlement",
        referenceId: sale.saleId,
        amountMinor: Math.abs(deltaMinor),
        balanceAfterMinor: wallet.availableMinor,
        note: `Final settlement adjustment for sale ${sale.saleId}`,
      });
    }

    const previousStatus = sale.settledStatus;
    sale.status = newStatus;
    sale.settledStatus = newStatus;
    sale.settledNetMinor = desiredNetMinor;
    sale.updatedAt = nowIso();

    const settlement = {
      settlementId: this.store.settlementSeq.next(),
      saleId: sale.saleId,
      userId: sale.userId,
      previousStatus,
      newStatus,
      amountMinor: desiredNetMinor,
      deltaMinor,
      createdAt: nowIso(),
    };

    this.store.finalSettlements.set(settlement.settlementId, settlement);
    return settlement;
  }

  reconcileSalesBatch(updates) {
    return updates.map(({ saleId, status }) =>
      this.reconcileSale(saleId, status),
    );
  }

  initiateWithdrawal({ userId, amountRupees }) {
    const wallet = this.store.ensureWallet(userId);
    const amountMinor = toMinorUnits(amountRupees);
    const lastRequestedAt = wallet.lastWithdrawalRequestedAt
      ? new Date(wallet.lastWithdrawalRequestedAt).getTime()
      : null;

    if (lastRequestedAt !== null && Date.now() - lastRequestedAt < DAY_MS) {
      throw new Error("Only one withdrawal is allowed every 24 hours");
    }

    if (wallet.availableMinor < amountMinor) {
      throw new Error("Insufficient withdrawable balance");
    }

    wallet.availableMinor -= amountMinor;
    wallet.lockedMinor += amountMinor;
    wallet.lastWithdrawalRequestedAt = nowIso();

    const withdrawal = {
      withdrawalId: this.store.withdrawalSeq.next(),
      userId,
      amountMinor,
      status: "requested",
      requestedAt: nowIso(),
      updatedAt: nowIso(),
    };

    this.store.withdrawals.set(withdrawal.withdrawalId, withdrawal);
    this.store.addLedgerEntry({
      userId,
      type: "reserve",
      referenceType: "withdrawal",
      referenceId: withdrawal.withdrawalId,
      amountMinor,
      balanceAfterMinor: wallet.availableMinor,
      note: `Withdrawal requested ${withdrawal.withdrawalId}`,
    });

    return withdrawal;
  }

  updateWithdrawalStatus(withdrawalId, newStatus) {
    if (
      !["processing", "completed", "failed", "cancelled", "rejected"].includes(
        newStatus,
      )
    ) {
      throw new Error("Unsupported withdrawal status");
    }

    const withdrawal = this.store.withdrawals.get(withdrawalId);
    if (!withdrawal) {
      throw new Error(`Withdrawal not found: ${withdrawalId}`);
    }

    if (withdrawal.status === newStatus) {
      return withdrawal;
    }

    const wallet = this.store.ensureWallet(withdrawal.userId);
    const previousStatus = withdrawal.status;

    if (newStatus === "processing") {
      withdrawal.status = newStatus;
      withdrawal.updatedAt = nowIso();
      return withdrawal;
    }

    if (newStatus === "completed") {
      wallet.lockedMinor -= withdrawal.amountMinor;
      withdrawal.status = newStatus;
      withdrawal.updatedAt = nowIso();
      withdrawal.completedAt = nowIso();

      this.store.addLedgerEntry({
        userId: withdrawal.userId,
        type: "debit",
        referenceType: "withdrawal_completed",
        referenceId: withdrawal.withdrawalId,
        amountMinor: withdrawal.amountMinor,
        balanceAfterMinor: wallet.availableMinor,
        note: `Withdrawal completed ${withdrawal.withdrawalId}`,
      });

      return withdrawal;
    }

    if (["failed", "cancelled", "rejected"].includes(newStatus)) {
      wallet.lockedMinor -= withdrawal.amountMinor;
      wallet.availableMinor += withdrawal.amountMinor;
      withdrawal.status = newStatus;
      withdrawal.updatedAt = nowIso();
      withdrawal.failedAt = nowIso();

      this.store.addLedgerEntry({
        userId: withdrawal.userId,
        type: "credit",
        referenceType: "withdrawal_reversal",
        referenceId: withdrawal.withdrawalId,
        amountMinor: withdrawal.amountMinor,
        balanceAfterMinor: wallet.availableMinor,
        note: `Withdrawal reversed from ${previousStatus} to ${newStatus}`,
      });

      return withdrawal;
    }

    throw new Error("Unsupported withdrawal transition");
  }

  getUserSummary(userId) {
    const wallet = this.store.ensureWallet(userId);
    const sales = Array.from(this.store.sales.values()).filter(
      (sale) => sale.userId === userId,
    );
    const withdrawals = Array.from(this.store.withdrawals.values()).filter(
      (wd) => wd.userId === userId,
    );

    return {
      userId,
      wallet: {
        availableRupees: fromMinorUnits(wallet.availableMinor),
        lockedRupees: fromMinorUnits(wallet.lockedMinor),
      },
      sales: sales.map((sale) => ({
        saleId: sale.saleId,
        brandId: sale.brandId,
        status: sale.status,
        earningRupees: fromMinorUnits(sale.earningMinor),
        advancePaidRupees: fromMinorUnits(sale.advancePaidMinor),
        settledNetRupees: fromMinorUnits(sale.settledNetMinor),
      })),
      withdrawals: withdrawals.map((withdrawal) => ({
        withdrawalId: withdrawal.withdrawalId,
        amountRupees: fromMinorUnits(withdrawal.amountMinor),
        status: withdrawal.status,
      })),
    };
  }
}

module.exports = {
  PayoutSystem,
};
