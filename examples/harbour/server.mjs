/** A made-up shop system for trying Nate. Run: node server.mjs 4010. The login token is harbour-demo-token. */
import { createServer } from "node:http";

const counts = [
  { siteId: "north", siteName: "North Street", item: "sourdough", count: 12, submittedAt: "2026-12-30T08:40:00+11:00", cost: 3.1 },
  { siteId: "north", siteName: "North Street", item: "croissant", count: 0, submittedAt: "2026-12-30T08:40:00+11:00", cost: 1.4 },
  { siteId: "harbour", siteName: "Harbour Quay", item: "sourdough", count: 7, submittedAt: "2026-12-30T09:20:00+11:00", cost: 3.1 },
];
const jobs = [
  { id: "J1", siteId: "north", title: "Oven door will not close", status: "open", reportedAt: "2026-12-27", contractorQuote: 420 },
  { id: "J2", siteId: "harbour", title: "Light flickering in store room", status: "open", reportedAt: "2026-12-29", contractorQuote: 90 },
];

const names = { sourdough: "Sourdough", croissant: "Butter croissant" };
const siteNames = { north: "North Street", harbour: "Harbour Quay" };
const prices = { "north/sourdough": 8, "north/croissant": 5, "harbour/sourdough": 8 };

const port = Number(process.argv[2] ?? 4010);
createServer(async (req, res) => {
  const url = new URL(req.url, "http://shop");
  const send = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (req.headers.authorization !== "Bearer harbour-demo-token") return send(401, { error: "bad token" });
  const site = url.searchParams.get("siteId");
  const mine = (rows) => rows.filter((row) => !site || row.siteId === site);
  if (req.method === "GET" && url.pathname === "/counts") return send(200, { items: mine(counts), total: counts.length });
  if (req.method === "GET" && url.pathname === "/jobs") return send(200, mine(jobs));
  if (req.method === "GET" && url.pathname === "/sites") return send(200, [{ siteId: "north", siteName: "North Street" }, { siteId: "harbour", siteName: "Harbour Quay" }]);
  const price = /^\/sites\/([^/]+)\/prices\/([^/]+)$/.exec(url.pathname);
  if (price && (!(price[1] in siteNames) || !(price[2] in names))) return send(404, { error: "not found" });
  if (req.method === "GET" && price) return send(200, { siteId: price[1], siteName: siteNames[price[1]], itemId: price[2], itemName: names[price[2]], price: prices[`${price[1]}/${price[2]}`] ?? null, cost: 3.1 });
  if (req.method === "PUT" && price) {
    let text = "";
    for await (const chunk of req) text += chunk;
    prices[`${price[1]}/${price[2]}`] = JSON.parse(text).price;
    console.log(`price changed: ${price[1]} ${price[2]} ${text}`);
    return send(200, { siteId: price[1], itemId: price[2], price: JSON.parse(text).price });
  }
  send(404, { error: "not found" });
}).listen(port, "127.0.0.1", () => console.log(`The made-up shop is at http://127.0.0.1:${port}`));
