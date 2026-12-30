import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { mintWebToken, verifyWebToken } from "../../src/runtime/web-token.ts";

const secret = "s".repeat(32);
const now = new Date("2026-12-30T00:00:00Z");
const at = (s: number) => new Date(now.getTime() + s * 1000);
const forge = (header: object, claims: object, key = secret) => {
  const text = [header, claims].map((p) => Buffer.from(JSON.stringify(p)).toString("base64url")).join(".");
  return `${text}.${createHmac("sha256", key).update(text).digest("base64url")}`;
};

test("a minted token names its person until it expires", () => {
  const token = mintWebToken({ person: "maria", assistant: "stock_checker", secret, now });
  assert.equal(verifyWebToken(token, { assistant: "stock_checker", secret, now }), "maria");
  assert.equal(verifyWebToken(token, { assistant: "stock_checker", secret, now: at(601) }), undefined);
});

test("a token for another assistant, another secret or a changed person is refused", () => {
  const token = mintWebToken({ person: "maria", assistant: "stock_checker", secret, now });
  assert.equal(verifyWebToken(token, { assistant: "other", secret, now }), undefined);
  assert.equal(verifyWebToken(token, { assistant: "stock_checker", secret: "t".repeat(32), now }), undefined);
  const [h, , m] = token.split(".");
  const body = Buffer.from(JSON.stringify({ sub: "sam", aud: "stock_checker", iat: 0, exp: 9e9 })).toString("base64url");
  assert.equal(verifyWebToken(`${h}.${body}.${m}`, { assistant: "stock_checker", secret, now }), undefined);
});

test("correctly signed tokens with the wrong shape are refused", () => {
  const s = now.getTime() / 1000;
  const good = { sub: "maria", aud: "a", iat: s, exp: s + 60 };
  const check = (h: object, c: object) => verifyWebToken(forge(h, c), { assistant: "a", secret, now });
  assert.equal(check({ alg: "HS256" }, good), "maria");
  assert.equal(check({ alg: "none" }, good), undefined);
  assert.equal(check({ alg: "HS256" }, { ...good, exp: s + 86400 }), undefined, "lives too long");
  assert.equal(check({ alg: "HS256" }, { ...good, iat: s + 3600, exp: s + 3700 }), undefined, "from the future");
  assert.equal(check({ alg: "HS256" }, { ...good, sub: "" }), undefined);
  for (const junk of [undefined, "", "a.b", "a.b.c"]) assert.equal(verifyWebToken(junk, { assistant: "a", secret, now }), undefined);
});

test("a short or missing secret is an error, never an open door", () => {
  assert.throws(() => mintWebToken({ person: "maria", assistant: "a", secret: "short" }), /32 characters/);
  assert.throws(() => verifyWebToken("a.b.c", { assistant: "a", secret: undefined }), /32 characters/);
});
