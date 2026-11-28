import { test } from "node:test";
import assert from "node:assert/strict";
import { Interface, ZeroAddress, type BrowserProvider } from "ethers";
import {
  ABI,
  allowedActions,
  amountText,
  loadAccount,
  parseAmount,
  readableError,
  roleFor,
  type LiveDeal,
} from "./web3.ts";

const buyer = `0x${"1".repeat(40)}`;
const seller = `0x${"2".repeat(40)}`;
const arbiter = `0x${"3".repeat(40)}`;
const outsider = `0x${"4".repeat(40)}`;
const deal: LiveDeal = {
  id: 1,
  buyer,
  seller,
  arbiter,
  token: ZeroAddress,
  amount: 1000000000000000001n,
  state: 1,
  deadline: 2000,
  disputedAt: 1000,
  feeBps: 150,
};

test("amount conversion preserves wei and token precision without floating point", () => {
  assert.equal(parseAmount("1.000000000000000001", 18), deal.amount);
  assert.equal(amountText(deal.amount, 18), "1.000000000000000001");
  assert.equal(parseAmount("123.000001", 6), 123000001n);
  for (const value of ["0", "-1", "Infinity", "1e18", "nope", "0.0000001"])
    assert.throws(() => parseAmount(value, 6));
});
test("funded permissions follow buyer/seller/deadline/arbiter rules", () => {
  assert.equal(allowedActions(deal, buyer, 1999).release, true);
  assert.equal(allowedActions(deal, buyer, 1999).refund, false);
  assert.equal(allowedActions(deal, buyer, 2000).refund, true);
  assert.equal(allowedActions(deal, seller, 0).refund, true);
  assert.equal(allowedActions(deal, seller, 0).release, false);
  assert.equal(allowedActions(deal, seller, 0).dispute, true);
  assert.equal(allowedActions({ ...deal, arbiter: ZeroAddress }, seller, 0).dispute, false);
  assert.equal(allowedActions(deal, outsider, 3000).refund, false);
  assert.equal(allowedActions(deal, outsider, 3000).dispute, false);
});
test("disputes enforce arbiter-only resolution and the exact 30-day timeout", () => {
  const d = { ...deal, state: 2 };
  const timeout = d.disputedAt + 30 * 86400;
  assert.equal(allowedActions(d, arbiter, 0).resolve, true);
  assert.equal(allowedActions(d, buyer, 0).resolve, false);
  assert.equal(allowedActions(d, outsider, timeout - 1).timeout, false);
  assert.equal(allowedActions(d, outsider, timeout).timeout, true);
  assert.equal(allowedActions(d, buyer, timeout).release, false);
  assert.equal(allowedActions(d, seller, timeout).refund, false);
  assert.equal(roleFor(deal, buyer), "Buyer");
  assert.equal(roleFor(deal, seller), "Seller");
  assert.equal(roleFor(deal, arbiter), "Arbiter");
});
test("settled escrows expose no further settlement actions", () => {
  for (const state of [3, 4, 5]) {
    const a = allowedActions({ ...deal, state }, buyer, 9999999);
    assert.deepEqual(
      [a.release, a.refund, a.dispute, a.resolve, a.timeout],
      [false, false, false, false, false],
    );
  }
});
test("account loader decodes the supplied contract layout and reads real claimable values", async () => {
  const iface = new Interface(ABI);
  const fake = {
    send: async () => "0xaa36a7",
    getCode: async () => "0x1234",
    call: async (tx: { data: string }) => {
      const fn = iface.parseTransaction({ data: tx.data })!;
      const outputs: Record<string, unknown[]> = {
        escrowCount: [2n],
        feeBps: [150],
        paused: [false],
        claimable: [333n],
        getEscrow: [[buyer, 1, 150, 2000, seller, 0, arbiter, ZeroAddress, deal.amount]],
      };
      return iface.encodeFunctionResult(fn.name, outputs[fn.name]);
    },
    resolveName: async (name: string) => name,
  } as unknown as BrowserProvider;
  const result = await loadAccount(fake, buyer, () => {});
  assert.equal(result.deals.length, 2);
  assert.equal(result.deals[0].amount, deal.amount);
  assert.equal(result.deals[0].seller, seller);
  assert.equal(result.deals[0].deadline, 2000);
  assert.equal(result.assets[0].claimable, 333n);
  assert.equal(result.feeBps, 150);
  assert.equal(result.paused, false);
});
test("account loader rejects Hardhat and missing deployment rather than showing demo data", async () => {
  await assert.rejects(
    () =>
      loadAccount({ send: async () => "0x7a69" } as unknown as BrowserProvider, buyer, () => {}),
    /Sepolia/,
  );
  await assert.rejects(
    () =>
      loadAccount(
        { send: async () => "0xaa36a7", getCode: async () => "0x" } as unknown as BrowserProvider,
        buyer,
        () => {},
      ),
    /No contract/,
  );
});
test("wallet rejection produces a useful error", () => {
  assert.match(readableError({ code: "ACTION_REJECTED" }), /cancelled/);
  assert.equal(readableError({ reason: "DeadlineNotReached()" }), "DeadlineNotReached()");
});
