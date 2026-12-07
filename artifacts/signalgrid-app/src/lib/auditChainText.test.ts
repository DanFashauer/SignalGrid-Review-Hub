/**
 * Pins the sentences `chainBreak` and `chainGap` build for the audit page when a
 * hash chain is broken or only partly verified. Each argument sets only the fields
 * the helper under test reads; the cast through `unknown` is deliberate.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chainBreak, chainGap } from "./auditChain.ts";
import type { ChainVerdict } from "./auditChain.ts";

describe("chainBreak", () => {
  it("names a memory-core break by its one-based tenant sequence", () => {
    assert.equal(chainBreak({ brokenAtSeq: 3, brokenAtLedgerIndex: null } as unknown as ChainVerdict), "sequence 3");
  });

  it("names a durable break by its zero-based global ledger index, index 0 included", () => {
    assert.equal(
      chainBreak({ brokenAtSeq: null, brokenAtLedgerIndex: 0 } as unknown as ChainVerdict),
      "global ledger index 0 (zero-based)",
    );
  });

  it("returns an empty string when no break was located", () => {
    assert.equal(chainBreak({ brokenAtSeq: null, brokenAtLedgerIndex: null } as unknown as ChainVerdict), "");
  });

  it("counts sequence 0 as located, ahead of a ledger index", () => {
    assert.equal(chainBreak({ brokenAtSeq: 0, brokenAtLedgerIndex: 5 } as unknown as ChainVerdict), "sequence 0");
  });
});

describe("chainGap", () => {
  it("says earlier events are unverified when only the retained recent window was verified", () => {
    assert.equal(
      chainGap({ unverified: "earlier", partial: true } as unknown as ChainVerdict),
      "verified for the retained recent events only; earlier events are not verified",
    );
  });

  it("says later records are unverified when the verifier stopped at its cap", () => {
    assert.equal(
      chainGap({ unverified: "later", partial: true } as unknown as ChainVerdict),
      "verified from the start of the ledger up to the verifier's cap; later records are not verified",
    );
  });

  it("falls back to generic partial wording when the unverified end is unknown", () => {
    assert.equal(chainGap({ unverified: "unknown", partial: true } as unknown as ChainVerdict), "only partially verified");
  });

  it("returns an empty string for a whole verification", () => {
    assert.equal(chainGap({ unverified: null, partial: false } as unknown as ChainVerdict), "");
  });
});
