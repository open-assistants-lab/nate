import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import { callAction } from "../../src/runtime/http.ts";
import { findAction, harbourAssistant } from "./support/fixtures.ts";
import { respondJson, startFakeBusiness, type FakeBusiness } from "./support/business-server.ts";

const TOKEN = "test-token-value";
const env = { STOCK_TOKEN: TOKEN };
const opened: FakeBusiness[] = [];

async function business(handler?: Parameters<typeof startFakeBusiness>[0]): Promise<FakeBusiness> {
  const server = await startFakeBusiness(handler);
  opened.push(server);
  return server;
}

after(async () => {
  await Promise.all(opened.map((server) => server.close()));
});

function actionAt(baseUrl: string, id: string) {
  const config = harbourAssistant(baseUrl);
  return findAction(config, id);
}

describe("callAction: request shape", () => {
  it("encodes path values, repeats array query keys, keeps the base path and sends the bearer token", async () => {
    const server = await business(respondJson(200, { counts: [] }));
    const action = actionAt(server.baseUrl, "stock.list_counts");
    const outcome = await callAction(action, { siteId: "north/1 ", item: ["rye", "sour dough"] }, env);
    assert.deepEqual(outcome, { kind: "response", status: 200, body: { counts: [] } });
    assert.equal(server.requests.length, 1);
    const seen = server.requests[0]!;
    assert.equal(seen.method, "GET");
    assert.equal(seen.url, "/api/sites/north%2F1%20/counts?item=rye&item=sour%20dough");
    assert.equal(seen.headers.authorization, `Bearer ${TOKEN}`);
  });

  it("sends body inputs as a JSON object with an idempotency key", async () => {
    const server = await business(respondJson(200, { siteId: "north", item: "rye", price: 3.5 }));
    const action = actionAt(server.baseUrl, "stock.set_price");
    await callAction(action, { siteId: "north", item: "rye", price: 3.5 }, env, { idempotencyKey: "r-123" });
    const seen = server.requests[0]!;
    assert.equal(seen.method, "PUT");
    assert.equal(seen.url, "/api/sites/north/prices/rye");
    assert.deepEqual(JSON.parse(seen.body), { price: 3.5 });
    assert.equal(seen.headers["idempotency-key"], "r-123");
    assert.equal(seen.headers["content-type"], "application/json");
  });

  it("uses NATE_<SYSTEM>_BASE_URL in place of the configured base URL", async () => {
    const server = await business(respondJson(200, { sites: [] }));
    const action = actionAt("https://stock.example.test/api", "stock.list_sites");
    const outcome = await callAction(action, {}, { ...env, NATE_STOCK_BASE_URL: server.baseUrl });
    assert.equal(outcome.kind, "response");
    assert.equal(server.requests.length, 1);
  });
});

describe("callAction: refusals before sending", () => {
  it("does not send when a secret variable is missing, and names the variable", async () => {
    const server = await business();
    const action = actionAt(server.baseUrl, "stock.list_sites");
    const outcome = await callAction(action, {}, {});
    assert.equal(outcome.kind, "not_sent");
    assert.match((outcome as { reason: string }).reason, /STOCK_TOKEN/);
    assert.equal(server.requests.length, 0);
  });

  it("does not send to a plain http host that is not local", async () => {
    const action = actionAt("http://stock.example.test/api", "stock.list_sites");
    const outcome = await callAction(action, {}, env);
    assert.equal(outcome.kind, "not_sent");
    assert.match((outcome as { reason: string }).reason, /https/);
  });

  it("does not send a path value that is empty", async () => {
    const server = await business();
    const action = actionAt(server.baseUrl, "stock.list_counts");
    const outcome = await callAction(action, {}, env);
    assert.equal(outcome.kind, "not_sent");
    assert.equal(server.requests.length, 0);
  });
});

describe("callAction: responses", () => {
  it("returns a 3xx as a response with a null body and does not follow it", async () => {
    const server = await business((_request, response) => {
      response.writeHead(302, { location: "/api/elsewhere" });
      response.end();
    });
    const action = actionAt(server.baseUrl, "stock.list_sites");
    const outcome = await callAction(action, {}, env);
    assert.deepEqual(outcome, { kind: "response", status: 302, body: null });
    assert.equal(server.requests.length, 1);
  });

  it("marks a 2xx body that is not JSON as invalid JSON", async () => {
    const server = await business((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<html>ok</html>");
    });
    const outcome = await callAction(actionAt(server.baseUrl, "stock.list_sites"), {}, env);
    assert.deepEqual(outcome, { kind: "response", status: 200, body: null, invalidJson: true });
  });

  it("returns a null body for an empty response", async () => {
    const server = await business((_request, response) => {
      response.writeHead(204);
      response.end();
    });
    const outcome = await callAction(actionAt(server.baseUrl, "stock.list_sites"), {}, env);
    assert.deepEqual(outcome, { kind: "response", status: 204, body: null });
  });

  it("is uncertain when the response is larger than 1 MB", async () => {
    const big = "x".repeat(1024 * 1024 + 10);
    const server = await business(respondJson(200, { big }));
    const outcome = await callAction(actionAt(server.baseUrl, "stock.list_sites"), {}, env);
    assert.equal(outcome.kind, "uncertain");
  });

  it("is uncertain when the business does not answer in time", async () => {
    const server = await business(() => undefined);
    const outcome = await callAction(actionAt(server.baseUrl, "stock.list_sites"), {}, env, { timeoutMs: 100 });
    assert.equal(outcome.kind, "uncertain");
    assert.equal(server.requests.length, 1);
  });

  it("is uncertain when the connection is dropped after the request was sent", async () => {
    const server = await business((request) => {
      request.socket.destroy();
    });
    const outcome = await callAction(actionAt(server.baseUrl, "stock.set_price"), { siteId: "north", item: "rye", price: 3.5 }, env);
    assert.equal(outcome.kind, "uncertain");
    assert.equal(server.requests.length, 1);
  });

  it("is not sent when nothing is listening on the port", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const action = actionAt(`http://127.0.0.1:${port}/api`, "stock.list_sites");
    const outcome = await callAction(action, {}, env);
    assert.equal(outcome.kind, "not_sent");
  });
});
