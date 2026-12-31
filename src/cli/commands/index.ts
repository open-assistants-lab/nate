import type { Command } from "../command.ts";
import { accessCommand } from "./access.ts";
import { addCommand } from "./add.ts";
import { allowCommand } from "./allow.ts";
import { askCommand } from "./ask.ts";
import { checkCommand } from "./check.ts";
import { connectCommand } from "./connect.ts";
import { devCommand } from "./dev.ts";
import { newCommand } from "./new.ts";
import { personCommand } from "./person.ts";
import { receiptsCommand } from "./receipts.ts";
import { releaseCliCommands } from "./release.ts";
import { resolveCommand } from "./resolve.ts";
import { revokeCommand } from "./revoke.ts";
import { signedInCommand } from "./signed-in.ts";
import { testCommand } from "./test.ts";
import { tokenCommand } from "./token.ts";

/** Every `nate` command by name. Another module adds a command by adding one line here. */
export const commands: Record<string, Command> = {
  new: newCommand,
  connect: connectCommand,
  add: addCommand,
  person: personCommand,
  "signed-in": signedInCommand,
  allow: allowCommand,
  revoke: revokeCommand,
  access: accessCommand,
  check: checkCommand,
  ask: askCommand,
  dev: devCommand,
  test: testCommand,
  receipts: receiptsCommand,
  resolve: resolveCommand,
  token: tokenCommand,
  ...releaseCliCommands,
};
