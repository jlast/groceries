import { z } from "zod";

// Read-only selections observed in Jumbo's /lijstjes website bundles (2026-12-11):
// JUeA1Eom.js and DfS5dS_-.js: GetCustomerProductLists / GetProductList.
export const savedListsQuery = `query WeektableSavedLists($pagination: PaginationInput, $query: ProductListsQueryInput!) {
  productLists(query: $query, pagination: $pagination) {
    total
    items { id title type description productsCount }
  }
}`;
export const followingListsQuery = `query WeektableFollowingLists($pagination: PaginationInput) {
  followingLists(pagination: $pagination) {
    total
    items { id title type description productsCount }
  }
}`;
export const savedListQuery = `query WeektableSavedList($id: ID!, $pagination: PaginationInput) {
  productListV2(id: $id) {
    id title type description productsCount
    items(pagination: $pagination) {
      id sku
      quantity { amount unit }
      product { sku title packSizeDisplay }
    }
  }
}`;

const pagination = z.object({ offset: z.number().int().min(0).max(10000).default(0), limit: z.number().int().min(1).max(50).default(25) });
const metadata = z.object({ id: z.string().min(1), title: z.string(), type: z.string(), description: z.string().nullish(), productsCount: z.number().int().nonnegative() });
const item = z.object({
  id: z.string().nullish(), sku: z.string().nullish(),
  quantity: z.object({ amount: z.number().nonnegative(), unit: z.string() }).nullish(),
  product: z.object({ sku: z.string().nullish(), title: z.string(), packSizeDisplay: z.string().nullish() }).nullish(),
});

function pageResult(offset, items, total) {
  if (items.length === 0 && offset < total) throw new Error("Jumbo gaf een onvolledige lijst terug. Probeer het opnieuw.");
  return { offset, total, next_offset: offset + items.length < total ? offset + items.length : null };
}
function mapMetadata(list) {
  return { id: list.id, title: list.title.slice(0, 200), type: list.type, description: (list.description || "").slice(0, 1000), products_count: list.productsCount };
}

export async function listSavedLists(client, input = {}) {
  const { offset, limit, kind } = pagination.extend({ kind: z.enum(["CUSTOMER", "FAVORITE", "FOLLOWING"]).default("CUSTOMER") }).parse(input);
  const variables = kind === "FOLLOWING" ? { pagination: { offset, limit } } : { pagination: { offset, limit }, query: { type: kind } };
  const data = await client.executeGraphql(kind === "FOLLOWING" ? followingListsQuery : savedListsQuery, variables, "JUMBO_WEB-list");
  const result = z.object({ total: z.number().int().nonnegative(), items: z.array(metadata) }).parse(kind === "FOLLOWING" ? data?.followingLists : data?.productLists);
  return { ...pageResult(offset, result.items, result.total), lists: result.items.map(mapMetadata) };
}

export async function getSavedList(client, input) {
  const { list_id, offset, limit } = pagination.extend({ list_id: z.string().min(1).max(200) }).parse(input);
  const data = await client.executeGraphql(savedListQuery, { id: list_id, pagination: { offset, limit } }, "JUMBO_WEB-list");
  const result = z.object({ productListV2: metadata.extend({ items: z.array(item) }).nullable() }).parse(data).productListV2;
  if (!result) throw new Error("Dit Jumbo-lijstje bestaat niet of is niet toegankelijk.");
  if (result.id !== list_id) throw new Error("Jumbo gaf een ander lijstje terug dan gevraagd.");
  return {
    ...mapMetadata(result), ...pageResult(offset, result.items, result.productsCount),
    items: result.items.map(entry => ({
      id: entry.id ?? null, sku: entry.sku ?? entry.product?.sku ?? null,
      quantity: entry.quantity ?? null,
      title: entry.product?.title.slice(0, 300) ?? null,
      pack_size: entry.product?.packSizeDisplay?.slice(0, 120) ?? null,
    })),
    note: "Dit zijn producten en verpakkingsaantallen. Porties, ingrediënthoeveelheden en bereidingswijze zijn geen onderdeel van dit lijstje.",
  };
}

export function registerSavedListTools(server, client) {
  const result = operation => async args => {
    try { return { content: [{ type: "text", text: JSON.stringify(await operation(client, args)) }] }; }
    catch (error) { return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Jumbo-lijstjes konden niet worden gelezen." }] }; }
  };
  server.registerTool("jumbo_list_saved_lists", {
    title: "Opgeslagen Jumbo-lijstjes", description: "Read named personal Jumbo lists (CUSTOMER), favourite products (FAVORITE), or followed/saved shared lists (FOLLOWING). Supports pagination. Does not change Jumbo.",
    annotations: { readOnlyHint: true },
    inputSchema: pagination.extend({ kind: z.enum(["CUSTOMER", "FAVORITE", "FOLLOWING"]).default("CUSTOMER") }),
  }, result(listSavedLists));
  server.registerTool("jumbo_get_saved_list", {
    title: "Eén Jumbo-lijstje lezen", description: "Read products, pack sizes and quantities of one selected named list. Not a recipe or cooking instructions. Follow next_offset to read the entire list.",
    annotations: { readOnlyHint: true }, inputSchema: pagination.extend({ list_id: z.string().min(1).max(200) }),
  }, result(getSavedList));
}
