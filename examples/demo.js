"use strict";

const { PayoutSystem, fromMinorUnits } = require("../src");

function printJson(title, value) {
  console.log(`\n${title}`);
  console.log(JSON.stringify(value, null, 2));
}

function demo() {
  const system = new PayoutSystem();

  system.createUser("john_doe");
  system.createBrand("brand_1");

  const sale1 = system.createSale({
    userId: "john_doe",
    brandId: "brand_1",
    earningRupees: 40,
  });
  const sale2 = system.createSale({
    userId: "john_doe",
    brandId: "brand_1",
    earningRupees: 40,
  });
  const sale3 = system.createSale({
    userId: "john_doe",
    brandId: "brand_1",
    earningRupees: 40,
  });

  const firstAdvanceRun = system.runAdvancePayoutJob();
  const secondAdvanceRun = system.runAdvancePayoutJob();

  printJson(
    "Advance payout run #1",
    firstAdvanceRun.map((x) => ({
      id: x.advancePayoutId,
      saleId: x.saleId,
      amount: fromMinorUnits(x.amountMinor),
    })),
  );
  printJson("Advance payout run #2 (idempotent)", secondAdvanceRun);

  system.reconcileSale(sale1.saleId, "rejected");
  system.reconcileSale(sale2.saleId, "approved");
  system.reconcileSale(sale3.saleId, "approved");

  printJson(
    "User summary after reconciliation",
    system.getUserSummary("john_doe"),
  );

  const withdrawal = system.initiateWithdrawal({
    userId: "john_doe",
    amountRupees: 68,
  });
  printJson("Withdrawal requested", {
    withdrawalId: withdrawal.withdrawalId,
    amountRupees: fromMinorUnits(withdrawal.amountMinor),
    status: withdrawal.status,
  });

  const reversed = system.updateWithdrawalStatus(
    withdrawal.withdrawalId,
    "failed",
  );
  printJson("Withdrawal after failure recovery", {
    withdrawalId: reversed.withdrawalId,
    amountRupees: fromMinorUnits(reversed.amountMinor),
    status: reversed.status,
  });

  printJson("Final user summary", system.getUserSummary("john_doe"));
}

if (require.main === module) {
  demo();
}

module.exports = {
  demo,
};
