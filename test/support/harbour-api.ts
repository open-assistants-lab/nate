/** A made-up shop system for tests and the example. Run directly to serve it: `node test/support/harbour-api.ts 4010`. */
import { createServer, type IncomingMessage } from "node:http";

export const TOKEN = "harbour-demo-token";
const start = () => ({
  counts: [
    { siteId: "north", siteName: "North Street", item: "sourdough", count: 12, submittedAt: "2026-12-30T08:40:00+11:00", cost: 3.1 },
    { siteId: "north", siteName: "North Street", item: "croissant", count: 0, submittedAt: "2026-12-30T08:40:00+11:00", cost: 1.4 },
    { siteId: "harbour", siteName: "Harbour Quay", item: "sourdough", count: 7, submittedAt: "2026-12-30T09:20:00+11:00", cost: 3.1 },
  ],
  prices: { "north/sourdough": 8, "harbour/sourdough": 8 } as Record<string, number>,
  jobs: [
    { id: "J1", siteId: "north", title: "Oven door will not close", status: "open", reportedAt: "2026-12-27", contractorQuote: 420 },
    { id: "J2", siteId: "harbour", title: "Light flickering in store room", status: "open", reportedAt: "2026-12-29", contractorQuote: 90 },
  ],
});

export interface HarbourApi {
  url: string;
  requests: { method: string; path: string; key?: string }[];
  state: ReturnType<typeof start>;
  /** What to do with the next write: apply it, then lose the reply; fail before applying it. */
  nextWrite: "normal" | "apply-then-drop" | "error-500";
  close(): Promise<void>;
}

const body = async (req: IncomingMessage) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  return JSON.parse(text || "{}") as Record<string, unknown>;
};

export async function startHarbourApi(port = 0): Promise<HarbourApi> {
  const api = { requests: [], state: start(), nextWrite: "normal" } as unknown as HarbourApi;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const send = (status: number, value: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    api.requests.push({ method: req.method!, path: url.pathname + url.search, key: req.headers["idempotency-key"] as string | undefined });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: "bad token" });
    const site = url.searchParams.get("siteId");
    // Deliberately leaks: extra fields, totals across sites, and every site when none is given.
    if (req.method === "GET" && url.pathname === "/counts") {
      return send(200, { items: api.state.counts.filter((c) => !site || c.siteId === site), total: api.state.counts.length });
    }
    if (req.method === "GET" && url.pathname === "/sites") return send(200, [{ siteId: "north", siteName: "North Street" }, { siteId: "harbour", siteName: "Harbour Quay" }]);
    if (req.method === "GET" && url.pathname === "/jobs") return send(200, api.state.jobs.filter((j) => !site || j.siteId === site));
    const price = /^\/sites\/([^/]+)\/prices\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && price) {
      const site = price[1] === "north" ? "North Street" : "Harbour Quay";
      return send(200, { siteId: price[1], siteName: site, itemId: price[2], itemName: price[2]!.replace(/^./, (c) => c.toUpperCase()), price: api.state.prices[`${price[1]}/${price[2]}`] ?? null, cost: 3.1 });
    }
    if (req.method === "PUT" && price) {
      const value = await body(req);
      const mode = api.nextWrite;
      api.nextWrite = "normal";
      if (mode === "error-500") return send(500, { error: "internal: harbour price is 8" });
      api.state.prices[`${price[1]}/${price[2]}`] = value.price as number;
      if (mode === "apply-then-drop") return void req.socket.destroy();
      return send(200, { siteId: price[1], itemId: price[2], price: value.price, cost: 3.1 });
    }
    send(404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  api.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  api.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return api;
}

if (import.meta.main) console.log((await startHarbourApi(Number(process.argv[2] ?? 4010))).url);
