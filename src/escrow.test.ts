import { test } from "node:test";
import assert from "node:assert/strict";
import { canRefund, isValidRecipient, validateAgreement, ZERO_ADDRESS } from "./escrow.ts";

const now = Date.parse("2026-06-01T12:00:00Z");
const valid = {
  title: "Website",
  seller: `0x${"a".repeat(40)}`,
  arbiter: "",
  amount: 2,
  deadline: "2026-06-20",
};
test("accepts a valid agreement with or without an arbiter", () => {
  assert.equal(validateAgreement(valid, now), "");
  assert.equal(validateAgreement({ ...valid, arbiter: `0x${"b".repeat(40)}` }, now), "");
});
test("rejects zero and malformed recipient addresses", () => {
  for (const address of [ZERO_ADDRESS, "0x123", "hello"])
    assert.equal(isValidRecipient(address), false);
  assert.notEqual(validateAgreement({ ...valid, seller: ZERO_ADDRESS }, now), "");
});
test("requires distinct buyer, seller, and arbiter addresses", () => {
  assert.notEqual(
    validateAgreement({ ...valid, arbiter: valid.seller.toUpperCase().replace("0X", "0x") }, now),
    "",
  );
  assert.notEqual(validateAgreement({ ...valid, buyer: valid.seller }, now), "");
  assert.notEqual(
    validateAgreement(
      { ...valid, buyer: `0x${"b".repeat(40)}`, arbiter: `0x${"b".repeat(40)}` },
      now,
    ),
    "",
  );
});
test("rejects empty titles, non-positive amounts and invalid deadlines", () => {
  for (const amount of [0, -1, Infinity, NaN])
    assert.notEqual(validateAgreement({ ...valid, amount }, now), "");
  for (const deadline of ["2026-05-20", "2027-06-20", "invalid"])
    assert.notEqual(validateAgreement({ ...valid, deadline }, now), "");
  assert.notEqual(validateAgreement({ ...valid, title: "  " }, now), "");
});
test("refund eligibility follows role, deadline and funded state", () => {
  const deal = { status: "Funded", role: "Buyer", date: "2026-06-20" };
  assert.equal(canRefund(deal, now), false);
  assert.equal(canRefund({ ...deal, role: "Seller" }, now), true);
  assert.equal(canRefund(deal, Date.parse("2026-06-21")), true);
  for (const status of ["Disputed", "Released", "Resolved", "Refunded"])
    assert.equal(canRefund({ ...deal, role: "Seller", status }, now), false);
});
