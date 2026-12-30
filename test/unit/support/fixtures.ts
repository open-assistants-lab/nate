import type { CompiledAction, CompiledAssistant, Grant, Person } from "../../../src/runtime/types.ts";

/** Synthetic Harbour Bakery assistant. `baseUrl` points at a fake business server in tests. */
export function harbourAssistant(baseUrl = "https://stock.example.test/api"): CompiledAssistant {
  return {
    business: "Harbour Bakery",
    timezone: "Australia/Sydney",
    assistant: "stock_checker",
    name: "Stock checker",
    revision: "rev-1",
    actions: [
      {
        id: "stock.list_counts",
        toolName: "stock_list_counts",
        system: "stock",
        description: "Stock counts for one site.",
        effect: "read",
        method: "GET",
        path: "/sites/{siteId}/counts",
        baseUrl,
        auth: { type: "bearer", env: "STOCK_TOKEN" },
        params: [
          { name: "siteId", in: "path", required: true, schema: { type: ["string", "number"] } },
          { name: "item", in: "query", required: false, schema: { type: "array", items: { type: "string" } } },
        ],
        scopeParam: "siteId",
        response: { items: "counts", scopeField: "siteId", fields: ["siteId", "item", "count"] },
      },
      {
        id: "stock.search_counts",
        toolName: "stock_search_counts",
        system: "stock",
        description: "Stock counts, optionally for one site.",
        effect: "read",
        method: "GET",
        path: "/counts",
        baseUrl,
        auth: { type: "bearer", env: "STOCK_TOKEN" },
        params: [{ name: "siteId", in: "query", required: false, schema: { type: ["string", "number", "array"] } }],
        scopeParam: "siteId",
        response: { items: "counts", scopeField: "siteId", fields: ["siteId", "item", "count"] },
      },
      {
        id: "stock.set_price",
        toolName: "stock_set_price",
        system: "stock",
        description: "Set the price of one item at one site.",
        effect: "write",
        method: "PUT",
        path: "/sites/{siteId}/prices/{item}",
        baseUrl,
        auth: { type: "bearer", env: "STOCK_TOKEN" },
        params: [
          { name: "siteId", in: "path", required: true, schema: { type: "string" } },
          { name: "item", in: "path", required: true, schema: { type: "string" } },
          { name: "price", in: "body", required: true, schema: { type: "number" } },
        ],
        scopeParam: "siteId",
        response: { scopeField: "siteId", fields: ["siteId", "item", "price"] },
      },
      {
        id: "stock.list_sites",
        toolName: "stock_list_sites",
        system: "stock",
        description: "All sites.",
        effect: "read",
        method: "GET",
        path: "/sites",
        baseUrl,
        auth: { type: "bearer", env: "STOCK_TOKEN" },
        params: [],
        response: { items: "sites" },
      },
      {
        id: "stock.list_orders",
        toolName: "stock_list_orders",
        system: "stock",
        description: "Orders, filtered by site on each row.",
        effect: "read",
        method: "GET",
        path: "/orders",
        baseUrl,
        auth: { type: "bearer", env: "STOCK_TOKEN" },
        params: [],
        response: { items: "orders", scopeField: "siteId", fields: ["siteId", "orderId", "status"] },
      },
      {
        id: "stock.cancel_order",
        toolName: "stock_cancel_order",
        system: "stock",
        description: "Cancel one order.",
        effect: "write",
        method: "POST",
        path: "/orders/{orderId}/cancel",
        baseUrl,
        auth: { type: "bearer", env: "STOCK_TOKEN" },
        params: [{ name: "orderId", in: "path", required: true, schema: { type: "string" } }],
        response: { scopeField: "siteId" },
      },
    ],
  };
}

export function person(id: string, grants: Grant[]): Person {
  return { id, name: id.charAt(0).toUpperCase() + id.slice(1), grants };
}

export function findAction(config: CompiledAssistant, id: string): CompiledAction {
  const action = config.actions.find((candidate) => candidate.id === id);
  if (action === undefined) throw new Error(`fixture has no action ${id}`);
  return action;
}
