import { readFileSync } from "node:fs";

/** The toolkit's own version, from the one place it is written. Not a business project's release number. */
export const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
