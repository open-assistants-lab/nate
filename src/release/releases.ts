import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ProjectError } from "../core/errors.ts";
import { writeFileAtomic } from "../core/files.ts";
import { compileAssistant, loadProject } from "../core/project.ts";

export interface Release {
  number: number;
  at: string;
  note?: string;
  /** Revision of each assistant at the time of the release. */
  assistants: Record<string, string>;
  digest: string;
}

/** `unchanged: true` when nothing changed since the current release, which is returned instead. */
export type ReleaseResult = Release & { unchanged?: true };

export interface RollbackResult {
  release: Release;
  notice: string;
}

interface ProjectFile {
  /** Slash-separated, relative to the project root. */
  path: string;
  content: string;
}

const RELEASES_DIR = [".nate", "releases"];

function releasesDir(root: string): string {
  return join(root, ...RELEASES_DIR);
}

/** Where a release keeps its copy of the definitions. */
export function releaseProjectDir(root: string, number: number): string {
  return join(releasesDir(root), String(number), "project");
}

/**
 * Copies nate.yaml, systems/ and assistants/ into a new release. Refuses a project that does not load.
 * Returns the current release, marked `unchanged`, when the definitions have not changed since it.
 */
export async function createRelease(root: string, opts: { note?: string; now?: Date } = {}): Promise<ReleaseResult> {
  const project = await loadProject(root);
  const assistants: Record<string, string> = {};
  for (const id of Object.keys(project.assistants).sort()) {
    assistants[id] = compileAssistant(project, id).revision;
  }

  const files = await collectProjectFiles(root);
  const digest = digestFiles(files);
  const current = await currentRelease(root);
  if (current !== undefined && current.digest === digest) return { ...current, unchanged: true };

  const number = (await listReleases(root)).reduce((max, release) => Math.max(max, release.number), 0) + 1;
  const release: Release = {
    number,
    at: (opts.now ?? new Date()).toISOString(),
    ...(opts.note === undefined ? {} : { note: opts.note }),
    assistants,
    digest,
  };

  // Written in a staging folder and renamed into place, so a half-made release is never listed.
  const staging = join(releasesDir(root), `.staging-${randomUUID()}`);
  for (const file of files) {
    await writeFileAtomic(join(staging, "project", file.path), file.content);
  }
  await writeFile(join(staging, "release.json"), `${JSON.stringify(release, null, 2)}\n`, "utf8");
  await rename(staging, join(releasesDir(root), String(number)));
  await setCurrent(root, number);
  return release;
}

/**
 * The release a deploy should use. Edited files become a new release. Files unchanged since the newest
 * release do not, so deploying after a rollback keeps the rollback.
 */
export async function releaseForDeploy(root: string): Promise<ReleaseResult & { rolledBackFrom?: number }> {
  const current = await currentRelease(root);
  const newest = (await listReleases(root)).at(-1);
  if (current !== undefined && newest !== undefined && newest.number !== current.number && newest.digest === digestFiles(await collectProjectFiles(root))) {
    return { ...current, unchanged: true, rolledBackFrom: newest.number };
  }
  return createRelease(root);
}

export async function listReleases(root: string): Promise<Release[]> {
  let names: string[];
  try {
    names = await readdir(releasesDir(root));
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
  const releases: Release[] = [];
  for (const name of names.filter((entry) => /^\d+$/.test(entry))) {
    releases.push(await readRelease(root, Number(name)));
  }
  return releases.sort((a, b) => a.number - b.number);
}

/** The release that is live. Undefined before the first release. */
export async function currentRelease(root: string): Promise<Release | undefined> {
  let text: string;
  try {
    text = await readFile(join(releasesDir(root), "current"), "utf8");
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
  const number = Number(text.trim());
  const releases = await listReleases(root);
  const release = releases.find((candidate) => candidate.number === number);
  if (release === undefined) {
    throw new ProjectError(`The current release is ${text.trim()}, but there is no release ${text.trim()} in .nate/releases.`, {
      hint: "Run nate releases to see what exists, then nate rollback <number> to choose one."
    });
  }
  return release;
}

/**
 * Points current at an earlier release: the one before current, or `number`. Refuses a release
 * whose files no longer match its digest. The working files are not changed.
 */
export async function rollback(root: string, number?: number): Promise<RollbackResult> {
  const current = await currentRelease(root);
  if (current === undefined) {
    throw new ProjectError("There is no current release to roll back from.", {
      hint: "Run nate release first."
    });
  }
  const releases = await listReleases(root);
  let target: Release | undefined;
  if (number === undefined) {
    target = releases.filter((release) => release.number < current.number).at(-1);
    if (target === undefined) {
      throw new ProjectError(`Release ${current.number} is the first release, so there is nothing earlier to roll back to.`, {
        hint: "Make a change and run nate release to have something to roll back to later."
      });
    }
  } else {
    target = releases.find((release) => release.number === number);
    if (target === undefined) {
      throw new ProjectError(`There is no release ${number}.`, {
        hint: "Run nate releases to see the list of releases."
      });
    }
    if (number >= current.number) {
      throw new ProjectError(`Release ${number} is not earlier than the current release ${current.number}.`, {
        hint: "Roll back only to an earlier release. Run nate releases to see the list."
      });
    }
  }

  await verifyRelease(root, target);
  await setCurrent(root, target.number);
  return { release: target, notice: rollbackNotice(current.number, target.number) };
}

/** Recomputes the digest of a release's files. Refuses it when they differ from what was recorded. */
export async function verifyRelease(root: string, release: Release): Promise<void> {
  const files = await readTree(releaseProjectDir(root, release.number));
  if (digestFiles(files) !== release.digest) {
    throw new ProjectError(`Release ${release.number} was altered after it was made, so it cannot be used.`, {
      file: releaseProjectDir(root, release.number),
      hint: `Restore .nate/releases/${release.number}/project from a copy, or make a new release from the working files with nate release.`
    });
  }
}

/** Every file a release keeps: nate.yaml, systems/ and assistants/, without people, secrets or dot files. */
async function collectProjectFiles(root: string): Promise<ProjectFile[]> {
  const files: ProjectFile[] = [];
  const nate = join(root, "nate.yaml");
  await refuseLink(nate);
  files.push({ path: "nate.yaml", content: await readFile(nate, "utf8") });
  for (const folder of ["systems", "assistants"]) {
    await refuseLink(join(root, folder));
    for (const file of await readTree(join(root, folder), folder)) files.push(file);
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function linkError(path: string): ProjectError {
  return new ProjectError(`${path} is a symbolic link, so it cannot be released.`, { file: path, hint: "Replace the link with a copy of the file." });
}

async function refuseLink(path: string): Promise<void> {
  const info = await lstat(path).catch(() => undefined);
  if (info?.isSymbolicLink()) throw linkError(path);
}

/** Reads regular files under `dir`, skipping dot entries and people.yaml. Refuses symbolic links. */
async function readTree(dir: string, prefix = ""): Promise<ProjectFile[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
  const files: ProjectFile[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "people.yaml") continue;
    const path = join(dir, entry.name);
    const logical = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isSymbolicLink()) throw linkError(path);
    if (entry.isDirectory()) {
      files.push(...(await readTree(path, logical)));
    } else if (entry.isFile()) {
      files.push({ path: logical, content: await readFile(path, "utf8") });
    }
  }
  return files;
}

/** Hash over every path and content, in path order. Equal projects always give equal digests. */
function digestFiles(files: ProjectFile[]): string {
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    hash.update(`${file.path}\0${Buffer.byteLength(file.content)}\0`);
    hash.update(file.content);
  }
  return hash.digest("hex");
}

async function readRelease(root: string, number: number): Promise<Release> {
  const file = join(releasesDir(root), String(number), "release.json");
  try {
    return JSON.parse(await readFile(file, "utf8")) as Release;
  } catch (error) {
    throw new ProjectError(`${file} cannot be read: ${error instanceof Error ? error.message : String(error)}`, {
      file,
      hint: `Release ${number} is damaged. Roll back to another release, or remove the folder if it was never used.`
    });
  }
}

async function setCurrent(root: string, number: number): Promise<void> {
  await writeFileAtomic(join(releasesDir(root), "current"), `${number}\n`);
}

function rollbackNotice(from: number, to: number): string {
  return [
    `Release ${to} is now current, rolled back from release ${from}. Your working files were not changed.`,
    "People's access is not rolled back: it is still what people.yaml says. Changes already made in business systems stay made.",
    "Your working files still hold the newer version, and nate ask and nate test use those. nate deploy uses the release above until you edit a file or run nate release.",
  ].join("\n");
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
