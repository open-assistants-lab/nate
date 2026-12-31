import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { findProjectRoot, loadPeopleFile, ProjectError } from "../core/index.ts";
import { readProjectEnv } from "../server/local.ts";
import { personFor } from "../runtime/people.ts";
import type { Args, Context } from "./command.ts";

/** The project named by --project, or the nearest folder above the current one that has nate.yaml. */
export async function projectRoot(args: Args, ctx: Context): Promise<string> {
  const named = args.string("project");
  if (named === undefined) return findProjectRoot(ctx.cwd);
  const root = resolve(ctx.cwd, named);
  if (!(await isFile(join(root, "nate.yaml")))) {
    throw new ProjectError(`${root} has no nate.yaml, so it is not a business project.`, {
      file: root,
      hint: "Point --project at the folder that holds nate.yaml, or leave it out to search upwards from here.",
    });
  }
  return root;
}

/** The environment a command sees: this shell's variables, with the project's .env on top, as the app sees it. */
export async function environmentFor(root: string, ctx: Context): Promise<Record<string, string | undefined>> {
  return { ...ctx.env, ...(await readProjectEnv(root)) };
}

/** Refuses a person who is not in people.yaml, before anything is started on their behalf. */
export async function requirePerson(root: string, id: string): Promise<void> {
  const people = await loadPeopleFile(root);
  if (personFor(people, id) === undefined) {
    throw new ProjectError(`There is no person named ${id} in people.yaml.`, {
      file: join(root, "people.yaml"),
      hint: `Add them first: nate person ${id} --name <name>.`,
    });
  }
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/** A package has its own copy of people.yaml, so a change to access must be copied there too. */
export async function isDeployed(root: string): Promise<boolean> {
  return stat(join(root, ".nate/deploy/compose.yaml")).then(() => true, () => false);
}
