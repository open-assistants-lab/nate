import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { addAssistant, createProject } from "../../../src/core/scaffold.ts";
import { connectSystem } from "../../../src/core/connect.ts";
import { ProjectError } from "../../../src/core/errors.ts";
import { compileAssistant, loadProject } from "../../../src/core/project.ts";
import { makeTempDir, readFixture, removeTempDir, writeFiles } from "./support.ts";

async function freshDir(t: { after(fn: () => unknown): void }): Promise<string> {
  const root = await makeTempDir();
  t.after(() => removeTempDir(root));
  return join(root, "harbour");
}

describe("createProject id", () => {
  it("gives the project an id from its business name and six random hex digits, different each time", async (t) => {
    const first = await freshDir(t);
    const second = await freshDir(t);
    await createProject(first, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    await createProject(second, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    const a = (await loadProject(first)).nate.id ?? "";
    const b = (await loadProject(second)).nate.id ?? "";
    assert.match(a, /^harbour-bakery-[0-9a-f]{6}$/);
    assert.match(b, /^harbour-bakery-[0-9a-f]{6}$/);
    assert.notEqual(a, b);
  });

  it("still gets a valid id when the business name has no letters in it", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, { business: "!!", timezone: "Australia/Sydney" });
    assert.match((await loadProject(dir)).nate.id ?? "", /^project-[0-9a-f]{6}$/);
  });
});

describe("createProject", () => {
  it("writes a project that loads straight away", async (t) => {
    const dir = await freshDir(t);
    const files = await createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    assert.deepEqual(files, ["nate.yaml", "people.yaml", ".gitignore", ".env.example", "README.md"]);

    const project = await loadProject(dir);
    assert.equal(project.nate.business, "Harbour Bakery");
    assert.deepEqual(project.nate.model, { provider: "anthropic", name: "claude-haiku-5-5" });
    assert.equal(await readFile(join(dir, "people.yaml"), "utf8"), "people: {}\n");
  });

  it("keeps secrets out of git and names the key variable without a value", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    const gitignore = await readFile(join(dir, ".gitignore"), "utf8");
    assert.match(gitignore, /^\.env$/m);
    assert.match(gitignore, /^\.nate\/$/m);
    assert.match(await readFile(join(dir, ".env.example"), "utf8"), /^ANTHROPIC_API_KEY=$/m);
  });

  it("names MODEL_API_KEY for a provider with no default variable", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, {
      business: "Harbour Bakery",
      timezone: "Australia/Sydney",
      model: { provider: "openai-compatible", name: "local-model", baseUrl: "https://llm.example.com/v1" }
    });
    assert.match(await readFile(join(dir, ".env.example"), "utf8"), /^MODEL_API_KEY=$/m);
  });

  it("refuses a folder that already has files, and leaves them alone", async (t) => {
    const dir = await freshDir(t);
    await writeFiles(dir, { "notes.txt": "keep\n" });
    await assert.rejects(
      createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" }),
      (error: unknown) => error instanceof ProjectError && /not empty/.test(error.message)
    );
    assert.equal(await readFile(join(dir, "notes.txt"), "utf8"), "keep\n");
    await assert.rejects(stat(join(dir, "nate.yaml")));
  });

  it("refuses an invalid time zone before writing anything", async (t) => {
    const dir = await freshDir(t);
    await assert.rejects(
      createProject(dir, { business: "Harbour Bakery", timezone: "Sydney/Nowhere" }),
      (error: unknown) => error instanceof ProjectError && /timezone/.test(error.message)
    );
    await assert.rejects(stat(dir));
  });
});

describe("addAssistant", () => {
  it("writes the three files, and the assistant compiles against connected actions", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    await connectSystem(dir, {
      id: "stock",
      specText: await readFixture("stock.openapi.json"),
      baseUrl: "https://stock.example.com",
      auth: { type: "bearer", env: "STOCK_API_TOKEN" },
      scopeParam: "siteId"
    });

    const files = await addAssistant(dir, {
      id: "stock_checker",
      name: "Stock checker",
      purpose: "Tell shop managers what was counted and what is missing.",
      actions: ["stock.list_counts"],
      telegramBot: "harbour_stock_bot"
    });
    assert.deepEqual(files, [
      "assistants/stock_checker/assistant.yaml",
      "assistants/stock_checker/instructions.md",
      "assistants/stock_checker/tests.yaml"
    ]);

    const instructions = await readFile(join(dir, "assistants", "stock_checker", "instructions.md"), "utf8");
    assert.match(instructions, /Tell shop managers what was counted/);
    assert.match(instructions, /Answer only from the results of the tools/);
    assert.match(instructions, /Missing is not zero/);
    assert.equal(await readFile(join(dir, "assistants", "stock_checker", "tests.yaml"), "utf8"), "tests: []\n");

    const project = await loadProject(dir);
    assert.deepEqual(project.assistants.stock_checker?.file.channels, {
      web: true,
      telegram: { botUsername: "harbour_stock_bot" }
    });
    const compiled = compileAssistant(project, "stock_checker");
    assert.deepEqual(compiled.actions.map((action) => action.id), ["stock.list_counts"]);
  });

  it("refuses an assistant folder that already exists", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    await writeFiles(dir, { "assistants/stock_checker/instructions.md": "keep me\n" });
    await assert.rejects(
      addAssistant(dir, { id: "stock_checker", name: "Stock checker", purpose: "Count stock.", actions: [] }),
      (error: unknown) => error instanceof ProjectError && /already exists/.test(error.message)
    );
    assert.equal(await readFile(join(dir, "assistants", "stock_checker", "instructions.md"), "utf8"), "keep me\n");
  });

  it("refuses an action from a system that is not connected, and names the file to add", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    await assert.rejects(
      addAssistant(dir, { id: "stock_checker", name: "Stock checker", purpose: "Count stock.", actions: ["stock.list_counts"] }),
      (error: unknown) => error instanceof ProjectError && /systems\/stock\.yaml/.test(error.message) && error.hint !== undefined
    );
    await assert.rejects(stat(join(dir, "assistants", "stock_checker")));
  });

  it("refuses an action the connected system does not have", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    await connectSystem(dir, { id: "stock", specText: await readFixture("stock.openapi.json"), auth: { type: "none" } });
    await assert.rejects(
      addAssistant(dir, { id: "stock_checker", name: "Stock checker", purpose: "Count stock.", actions: ["stock.set_price"] }),
      (error: unknown) => error instanceof ProjectError && /set_price/.test(error.message)
    );
  });

  it("refuses a bot username with an @ and an invalid assistant id", async (t) => {
    const dir = await freshDir(t);
    await createProject(dir, { business: "Harbour Bakery", timezone: "Australia/Sydney" });
    await assert.rejects(
      addAssistant(dir, { id: "stock_checker", name: "Stock checker", purpose: "Count stock.", actions: [], telegramBot: "@harbour_stock_bot" }),
      (error: unknown) => error instanceof ProjectError && /botUsername/.test(error.message)
    );
    await assert.rejects(
      addAssistant(dir, { id: "Stock Checker", name: "Stock checker", purpose: "Count stock.", actions: [] }),
      ProjectError
    );
  });
});
