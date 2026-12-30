import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { parsePeople, verifyWebToken } from "../../../src/runtime/index.ts";
import { serviceHealth } from "../../../src/release/health.ts";
import { fakeAssistant, WEB_SECRET as SECRET, type FakeAssistant } from "./support.ts";

const PEOPLE = parsePeople(`people:
  sam:
    name: Sam
    grants: []
  maria:
    name: Maria
    grants: []
`);

const check = (port: number, overrides: { secret?: string; people?: typeof PEOPLE } = {}) =>
  serviceHealth({ port, assistant: "stock_checker", secret: "secret" in overrides ? overrides.secret : SECRET, people: overrides.people ?? PEOPLE });

describe("serviceHealth", () => {
  let servers: FakeAssistant[] = [];
  before(() => { servers = []; });
  after(async () => { await Promise.all(servers.map((s) => s.close())); });

  it("is ok when health answers and the session route answers 404 to this assistant's token", async () => {
    const fake = await fakeAssistant();
    servers.push(fake);
    assert.equal(await check(fake.port), "ok");
    assert.equal(fake.streamRequests.length, 1);
  });

  it("sends a token for the assistant and for a person in people.yaml, and never sends the secret itself", async () => {
    const fake = await fakeAssistant();
    servers.push(fake);
    await check(fake.port);
    const token = fake.streamRequests[0]?.authorization?.replace(/^Bearer /, "");
    assert.equal(verifyWebToken(token, { assistant: "stock_checker", secret: SECRET }), "maria", "the first person by id");
    assert.doesNotMatch(JSON.stringify(fake.streamRequests), new RegExp(SECRET));
  });

  it("is not ours when the session route refuses the token with 401: another program, or an old secret", async () => {
    const fake = await fakeAssistant({ refuseAll: true });
    servers.push(fake);
    assert.equal(await check(fake.port), "not ours");
  });

  it("is unhealthy when health does not answer 200, and the session route is never asked", async () => {
    const fake = await fakeAssistant({ health: 503 });
    servers.push(fake);
    assert.equal(await check(fake.port), "unhealthy");
    assert.deepEqual(fake.streamRequests, []);
  });

  it("is unreachable when nothing listens on the port", async () => {
    const fake = await fakeAssistant();
    const port = fake.port;
    await fake.close();
    assert.equal(await check(port), "unreachable");
  });

  it("is unverified, and asks nothing more, when NATE_WEB_SECRET is not in .env", async () => {
    const fake = await fakeAssistant();
    servers.push(fake);
    assert.equal(await check(fake.port, { secret: undefined }), "unverified");
    assert.deepEqual(fake.streamRequests, []);
  });

  it("is unverified when people.yaml has nobody to sign in as", async () => {
    const fake = await fakeAssistant();
    servers.push(fake);
    assert.equal(await check(fake.port, { people: parsePeople("people: {}\n") }), "unverified");
    assert.deepEqual(fake.streamRequests, []);
  });

  it("is unverified for any other answer from the session route", async () => {
    const fake = await fakeAssistant({ streamStatus: 500 });
    servers.push(fake);
    assert.equal(await check(fake.port), "unverified");
  });
});
