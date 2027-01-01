import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import YAML from "yaml";
import { ProjectError } from "../../../src/core/errors.ts";
import { parsePeople } from "../../../src/runtime/people.ts";
import { createRelease, rollback } from "../../../src/release/releases.ts";
import { buildPackage, planServices, syncAccess } from "../../../src/release/package.ts";
import { addAirportAssistant, filesUnder, releaseProject, removeProject, textUnder } from "./support.ts";

type Compose = {
  name: string;
  services: Record<string, {
    build: string;
    ports: string[];
    restart: string;
    read_only: boolean;
    tmpfs: string[];
    cap_drop: string[];
    security_opt: string[];
    extra_hosts: string[];
    environment: Record<string, string>;
    volumes: string[];
  }>;
  volumes: Record<string, unknown>;
};

const SECRETS = ["airport-secret-7f3a9c", "unused-secret-42b8e1", "harbour-demo-token"];

async function twoAssistantProject(t: { after(fn: () => unknown): void }): Promise<string> {
  const root = await releaseProject();
  t.after(() => removeProject(root));
  await addAirportAssistant(root);
  await createRelease(root);
  return root;
}

async function compose(dir: string): Promise<Compose> {
  return YAML.parse(await readFile(join(dir, "compose.yaml"), "utf8")) as Compose;
}

describe("buildPackage", () => {
  it("refuses when there is no release yet", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await assert.rejects(buildPackage(root), (error: unknown) => error instanceof ProjectError && /no release/i.test(error.message));
  });

  it("builds from the current release, not from unreleased working files", async (t) => {
    const root = await twoAssistantProject(t);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Unreleased wording.\n");
    const result = await buildPackage(root);
    const instructions = await readFile(join(result.dir, "apps/stock_checker/agent/instructions.md"), "utf8");
    assert.doesNotMatch(instructions, /Unreleased wording/);
  });

  it("keeps a revoked person revoked after a rollback and a new package", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await createRelease(root);
    await writeFile(join(root, "assistants/stock_checker/instructions.md"), "Shorter answers.\n");
    await createRelease(root);

    await writeFile(join(root, "people.yaml"), "people:\n  maria:\n    name: Maria\n    grants: []\n");
    await rollback(root);
    const result = await buildPackage(root);

    const packaged = parsePeople(await readFile(join(result.dir, "access/people.yaml"), "utf8"));
    assert.deepEqual(packaged.maria?.grants, []);
    assert.match(await readFile(join(result.dir, "apps/stock_checker/agent/instructions.md"), "utf8"), /Report counts by item/);
  });

  it("refuses an invalid people.yaml before it touches the package already there", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    const before = await textUnder(dir);
    await writeFile(join(root, "people.yaml"), "people:\n  maria:\n    name: Maria\n    grants: nope\n");
    await assert.rejects(buildPackage(root), (error: unknown) => error instanceof ProjectError && /people\.yaml/.test(error.message));
    assert.deepEqual(await textUnder(dir), before);
  });

  it("names the compose project after the project's id, so two folders cannot share one", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir, project } = await buildPackage(root);
    assert.equal(project, "nate-harbour-bakery-a1b2c3");
    assert.equal((await compose(dir)).name, "nate-harbour-bakery-a1b2c3");
  });

  it("refuses a project with no id, and gives the exact line to add", async (t) => {
    const root = await twoAssistantProject(t);
    const nate = join(root, "nate.yaml");
    await writeFile(nate, (await readFile(nate, "utf8")).replace("id: harbour-bakery-a1b2c3\n", ""));
    await createRelease(root);
    await assert.rejects(buildPackage(root), (error: unknown) => error instanceof ProjectError
      && /has no id/.test(error.message)
      && /^id: harbour-bakery-[0-9a-f]{6}$/m.test(error.hint ?? ""));
  });

  it("refuses an output folder that contains the business project", async (t) => {
    const root = await twoAssistantProject(t);
    await assert.rejects(buildPackage(root, "."), (error: unknown) => error instanceof ProjectError && /contains the business project/.test(error.message));
  });

  it("writes one app per assistant, each with a Dockerfile that runs as a non-root user", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir, services } = await buildPackage(root);
    assert.deepEqual(services.map((s) => s.assistant), ["airport_checker", "stock_checker"]);
    for (const { assistant } of services) {
      const dockerfile = await readFile(join(dir, "apps", assistant, "Dockerfile"), "utf8");
      assert.match(dockerfile, /^FROM node:24-alpine$/m);
      assert.match(dockerfile, /^USER node$/m);
      assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/eve\/v1\/health/);
      assert.match(dockerfile, /eve build/);
      assert.match(dockerfile, /"start", "--host", "0\.0\.0\.0"\]$/m);
      assert.doesNotMatch(dockerfile, /sk-|secret/i);
    }
  });

  it("gives each packaged app an admin script that runs in the container, at the path the CLI uses", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir, services } = await buildPackage(root);
    for (const { assistant } of services) {
      const script = await readFile(join(dir, "apps", assistant, "agent/admin.ts"), "utf8");
      assert.match(script, /runAdmin\(config, process\.argv\.slice\(2\)/);
      assert.ok((await filesUnder(join(dir, "apps", assistant, "agent/lib/eve"))).includes("admin.ts"));
    }
  });

  it("installs every app from the lock that came with this version of Nate", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir, warnings } = await buildPackage(root);
    assert.deepEqual(warnings, []);
    for (const assistant of ["airport_checker", "stock_checker"]) {
      const app = join(dir, "apps", assistant);
      assert.match(await readFile(join(app, "Dockerfile"), "utf8"), /COPY package\.json package-lock\.json \.\/\nRUN npm ci\n/);
      const lock = JSON.parse(await readFile(join(app, "package-lock.json"), "utf8"));
      assert.equal(lock.packages[""].name, JSON.parse(await readFile(join(app, "package.json"), "utf8")).name);
    }
  });
});

describe("compose.yaml", () => {
  it("binds each assistant to loopback only, on its own port, with the hardening settings", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    const file = await compose(dir);
    assert.equal(file.services.airport_checker?.ports[0], "127.0.0.1:4100:3000");
    assert.equal(file.services.stock_checker?.ports[0], "127.0.0.1:4101:3000");
    for (const service of Object.values(file.services)) {
      assert.equal(service.ports.length, 1);
      assert.ok(service.ports[0]!.startsWith("127.0.0.1:"));
      assert.equal(service.read_only, true);
      assert.deepEqual(service.cap_drop, ["ALL"]);
      assert.deepEqual(service.security_opt, ["no-new-privileges:true"]);
      assert.equal(service.restart, "unless-stopped");
      assert.ok(service.tmpfs.includes("/tmp"));
      assert.ok(service.extra_hosts.includes("host.docker.internal:host-gateway"));
      assert.equal(service.environment.NATE_PEOPLE_FILE, "/access/people.yaml");
      assert.equal(service.environment.NATE_DATA_DIR, "/data");
    }
  });

  it("mounts the access directory read-only and keeps workflow data and app data in named volumes", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    const service = (await compose(dir)).services.stock_checker!;
    assert.ok(service.volumes.includes("./access:/access:ro"));
    assert.ok(service.volumes.includes("stock_checker_workflow:/app/.eve/.workflow-data"));
    assert.ok(service.volumes.includes("stock_checker_data:/data"));
    assert.doesNotMatch(service.volumes.join("\n"), /people\.yaml/);
  });

  it("passes each assistant only the variables it needs, as references", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    const file = await compose(dir);
    const shop = file.services.stock_checker!.environment;
    const airport = file.services.airport_checker!.environment;
    assert.match(shop.SHOP_TOKEN!, /^\$\{SHOP_TOKEN:\?.+\}$/);
    assert.equal(shop.AIRPORT_TOKEN, undefined);
    assert.match(airport.AIRPORT_TOKEN!, /^\$\{AIRPORT_TOKEN:\?.+\}$/);
    assert.equal(airport.SHOP_TOKEN, undefined);
    assert.match(shop.NATE_WEB_SECRET!, /^\$\{NATE_WEB_SECRET:\?.+\}$/);
  });

  it("maps each telegram assistant to its own token variables when there are several", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir, requiredEnv } = await buildPackage(root);
    const shop = (await compose(dir)).services.stock_checker!.environment;
    assert.match(shop.TELEGRAM_BOT_TOKEN!, /^\$\{STOCK_CHECKER_TELEGRAM_BOT_TOKEN:\?.+\}$/);
    assert.match(shop.TELEGRAM_WEBHOOK_SECRET_TOKEN!, /^\$\{STOCK_CHECKER_TELEGRAM_WEBHOOK_SECRET_TOKEN:\?.+\}$/);
    assert.ok(requiredEnv.includes("AIRPORT_CHECKER_TELEGRAM_BOT_TOKEN"));
  });

  it("uses the plain Telegram names for a single telegram assistant", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await createRelease(root);
    const { dir, requiredEnv } = await buildPackage(root);
    const env = (await compose(dir)).services.stock_checker!.environment;
    assert.match(env.TELEGRAM_BOT_TOKEN!, /^\$\{TELEGRAM_BOT_TOKEN:\?.+\}$/);
    assert.deepEqual(requiredEnv, ["NATE_WEB_SECRET", "SHOP_TOKEN", "TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET_TOKEN"]);
  });

  it("names the model's key variable for an Anthropic model", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await writeFile(join(root, "nate.yaml"), "nate: 1\nid: harbour-bakery-a1b2c3\nbusiness: Harbour Bakery\ntimezone: Australia/Sydney\nmodel: { provider: anthropic, name: claude-haiku-5-5 }\n");
    await createRelease(root);
    const { dir, requiredEnv } = await buildPackage(root);
    assert.ok(requiredEnv.includes("ANTHROPIC_API_KEY"));
    assert.match((await compose(dir)).services.stock_checker!.environment.ANTHROPIC_API_KEY!, /^\$\{ANTHROPIC_API_KEY:\?.+\}$/);
  });
});

describe("generated files", () => {
  it("never contain a secret value from the project's .env", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    const generated = await textUnder(dir);
    assert.ok(Object.keys(generated).includes("compose.yaml"));
    for (const [file, text] of Object.entries(generated)) {
      for (const secret of SECRETS) assert.ok(!text.includes(secret), `${file} contains a secret value`);
    }
  });

  it(".env.example lists the variable names with no values", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir, requiredEnv } = await buildPackage(root);
    const lines = (await readFile(join(dir, ".env.example"), "utf8")).trim().split("\n");
    assert.deepEqual(lines, requiredEnv.map((name) => `${name}=`));
    assert.ok(requiredEnv.includes("NATE_WEB_SECRET"));
  });

  it("README covers the operator's tasks, the proxy paths and the Telegram webhook", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    const readme = await readFile(join(dir, "README.md"), "utf8");
    for (const text of [
      "127.0.0.1:4100", "127.0.0.1:4101", "/eve/", "/.well-known/workflow/", "/eve/v1/telegram",
      "secret_token", "allowed_updates", "callback_query", "nate rollback", "nate sync-access", "docker compose --env-file ../../.env up", "docker compose --env-file ../../.env down",
      "nate receipts --deployed", "nate receipts --open", "nate resolve <receipt> happened|did-not-happen --by <person> --deployed", "docs/guides/website.md",
    ]) {
      assert.ok(readme.includes(text), `README is missing ${text}`);
    }
  });
});

describe("syncAccess", () => {
  it("copies people.yaml into the package and replaces the previous copy", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    await writeFile(join(root, "people.yaml"), "people: {}\n");
    const copied = await syncAccess(root, dir);
    assert.equal(copied, join(dir, "access", "people.yaml"));
    assert.equal(await readFile(copied, "utf8"), "people: {}\n");
  });

  it("refuses an invalid people.yaml and keeps the copy that was there", async (t) => {
    const root = await twoAssistantProject(t);
    const { dir } = await buildPackage(root);
    const before = await readFile(join(dir, "access", "people.yaml"), "utf8");
    await writeFile(join(root, "people.yaml"), "people:\n  maria:\n    name: Maria\n    grants: nope\n");
    await assert.rejects(syncAccess(root, dir), (error: unknown) => error instanceof ProjectError && /people\.yaml/.test(error.message));
    assert.equal(await readFile(join(dir, "access", "people.yaml"), "utf8"), before);
  });
});

describe("planServices", () => {
  const project = (ports: Record<string, number | undefined>) =>
    ({ assistants: Object.fromEntries(Object.entries(ports).map(([id, port]) => [id, { file: { port } }])) }) as unknown as Parameters<typeof planServices>[0];
  const ports = (p: Record<string, number | undefined>) => Object.fromEntries(planServices(project(p)).map((s) => [s.assistant, s.port]));

  it("keeps each assistant's port when another is added", () => {
    assert.deepEqual(ports({ stock: 4100, airport: 4101 }), { airport: 4101, stock: 4100 });
    assert.deepEqual(ports({ stock: 4100, airport: undefined }), { airport: 4101, stock: 4100 });
  });
  it("refuses two assistants on one port", () => {
    assert.throws(() => ports({ a: 4100, b: 4100 }), /both use port 4100/);
  });
});

describe("addresses on this machine", () => {
  it("are translated for the container, and can be set for the server only", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    const system = join(root, "systems/shop.yaml");
    await writeFile(system, (await readFile(system, "utf8")).replace(/baseUrl: .*/, "baseUrl: http://127.0.0.1:4010/api"));
    await createRelease(root);
    const compose = YAML.parse(await readFile(join((await buildPackage(root)).dir, "compose.yaml"), "utf8")) as { services: Record<string, { environment: Record<string, string> }> };
    assert.equal(compose.services.stock_checker!.environment.NATE_SHOP_BASE_URL, "${NATE_SHOP_DEPLOYED_BASE_URL:-http://host.docker.internal:4010/api}");
  });
});

describe("packaging again", () => {
  it("keeps the access folder itself, because a running container still has it mounted", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await createRelease(root);
    const { dir } = await buildPackage(root);
    const before = (await stat(join(dir, "access"))).ino;
    await writeFile(join(dir, "stale.txt"), "x");
    await buildPackage(root);
    assert.equal((await stat(join(dir, "access"))).ino, before);
    await assert.rejects(stat(join(dir, "stale.txt")));
  });
});

describe("vendor telemetry", () => {
  it("is off in the image before anything of Eve's runs", async (t) => {
    const root = await releaseProject();
    t.after(() => removeProject(root));
    await createRelease(root);
    const { dir } = await buildPackage(root);
    const dockerfile = await readFile(join(dir, "apps/stock_checker/Dockerfile"), "utf8");
    assert.ok(dockerfile.includes("ENV EVE_TELEMETRY_DISABLED=1"));
    assert.ok(dockerfile.indexOf("EVE_TELEMETRY_DISABLED") < dockerfile.indexOf("eve build"));
  });
});
