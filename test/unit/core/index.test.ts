import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as core from "../../../src/core/index.ts";

describe("core index", () => {
  it("exports the project, connect, scaffold and OpenAPI entry points", () => {
    for (const name of [
      "ProjectError",
      "NateFileSchema",
      "SystemFileSchema",
      "AssistantFileSchema",
      "TestsFileSchema",
      "parseYamlFile",
      "modelApiKeyEnv",
      "parseOpenApi",
      "listOperations",
      "findProjectRoot",
      "loadProject",
      "compileAssistant",
      "connectSystem",
      "createProject",
      "addAssistant"
    ]) {
      assert.notEqual(core[name as keyof typeof core], undefined, `${name} is exported`);
    }
  });
});
