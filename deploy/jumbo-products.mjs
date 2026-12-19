import { z } from "zod";

const skuSchema = z.string().min(1).max(80);
export async function getProducts(client, input) {
  const { skus } = z.object({ skus: z.array(skuSchema).min(1).max(25) }).parse(input);
  const unique = [...new Set(skus)];
  // ProductDetail / product(sku: String!) and these Product fields are used by Jumbo's website.
  const declarations = unique.map((_, i) => `$sku${i}: String!`).join(", ");
  const fields = unique.map((_, i) => `p${i}: product(sku: $sku${i}) { sku title packSizeDisplay image price { price promoPrice } availability { isAvailable } }`).join("\n");
  const variables = Object.fromEntries(unique.map((sku, i) => [`sku${i}`, sku]));
  const data = await client.executeGraphql(`query WeektableProducts(${declarations}) { ${fields} }`, variables, "JUMBO_WEB-list");
  const products = unique.flatMap((sku, i) => {
    const product = data?.[`p${i}`];
    if (!product || product.sku !== sku || typeof product.title !== "string" || !product.title.trim()) return [];
    return [{ sku, title: product.title, pack_size: product.packSizeDisplay ?? null, image: product.image ?? null,
      price: product.price?.price ?? null, promo_price: product.price?.promoPrice ?? null, is_available: product.availability?.isAvailable ?? false }];
  });
  return { products, unresolved_skus: unique.filter(sku => !products.some(product => product.sku === sku)) };
}
export async function searchCatalog(client, input) {
  const { query } = z.object({ query: z.string().trim().min(1).max(120) }).parse(input);
  const result = await client.searchProducts({ query, limit: 8 });
  if (!result.products.length) return { query, products: [] };
  const details = await getProducts(client, { skus: result.products.map(product => product.sku) });
  return { query, products: details.products };
}
export async function enrichShoppingList(client, list, known = new Map()) {
  const products = new Map(known);
  const missing = [...new Set(list.items.flatMap(item => item.sku && !products.has(item.sku) ? [item.sku] : []))];
  let lookupFailed = false;
  for (let offset = 0; offset < missing.length; offset += 25) {
    try {
      const result = await getProducts(client, { skus: missing.slice(offset, offset + 25) });
      if (result.unresolved_skus.length) lookupFailed = true;
      for (const product of result.products) products.set(product.sku, product);
    }
    catch { lookupFailed = true; }
  }
  return { ...list, product_lookup_failed: lookupFailed, items: list.items.map(item => ({ ...item, product: products.get(item.sku) ?? null })) };
}
export async function shoppingListOrigins(client, list) {
  if (typeof client.getBasket !== "function") return { basket_checked: false, basket_derived_ids: [] };
  try {
    const basket = await client.getBasket();
    const basketIds = new Set((basket.lines ?? []).flatMap(line => line.id ? [line.id] : []));
    return { basket_checked: true, basket_derived_ids: list.items.filter(item => item.id && basketIds.has(item.id)).map(item => item.id) };
  } catch { return { basket_checked: false, basket_derived_ids: [] }; }
}
export async function readShoppingListEvidence(client) {
  const list = await client.getShoppingList();
  return { ...await enrichShoppingList(client, list), ...await shoppingListOrigins(client, list) };
}
const basketFillSchema = z.object({
  lines: z.array(z.object({ sku: skuSchema, quantity: z.number().int().min(1).max(1000) })).min(1).max(100),
});

export async function fillBasket(client, input, signal) {
  const { lines } = basketFillSchema.parse(input);
  if (new Set(lines.map(line => line.sku)).size !== lines.length) throw new Error("Dubbele productcodes in de verzending.");
  function quantities(basket) {
    const totals = new Map();
    for (const row of basket.lines) totals.set(row.sku, (totals.get(row.sku) ?? 0) + row.quantity);
    return totals;
  }
  signal?.throwIfAborted();
  const before = await client.getBasket();
  if (!before.id && before.lines.length) throw new Error("Jumbo gaf geen herkenbaar online winkelmandje terug.");
  const existing = quantities(before);
  const missing = lines.map(line => ({ sku: line.sku, quantity: line.quantity - (existing.get(line.sku) ?? 0) })).filter(line => line.quantity > 0);
  if (!missing.length) return { basket: before, added: 0 };
  signal?.throwIfAborted();
  const data = await client.executeGraphql(`mutation BasketPageAddBasketItems($input: AddBasketLinesInput!) {
    addBasketLines(input: $input) {
      __typename
      ... on Basket { id }
      ... on BasketError { reason }
    }
  }`, { input: { lines: missing, type: "ECOMMERCE" } }, "JUMBO_WEB-basket");
  const result = data?.addBasketLines;
  if (result?.__typename === "BasketError") {
    const reason = typeof result.reason === "string" && /^[A-Z0-9_]{1,60}$/.test(result.reason) ? ` (${result.reason})` : "";
    throw new Error(`Jumbo heeft het aanvullen van het online mandje geweigerd${reason}.`);
  }
  if (result?.__typename !== "Basket" || typeof result.id !== "string" || !result.id || (before.id && result.id !== before.id)) throw new Error("Jumbo heeft het bijgewerkte winkelmandje niet bevestigd.");
  let after;
  for (let attempt = 0; attempt < 4; attempt++) {
    signal?.throwIfAborted();
    if (attempt) await new Promise(resolve => setTimeout(resolve, 250 * attempt));
    after = await client.getBasket();
    const actual = quantities(after);
    if (after.id === result.id && lines.every(line => (actual.get(line.sku) ?? 0) >= line.quantity)) {
      return { basket: after, added: missing.reduce((total, line) => total + line.quantity, 0) };
    }
  }
  throw new Error("De aantallen zijn niet bevestigd in het Jumbo-mandje. Bekijk je mandje voordat je het opnieuw aanvult.");
}

export function registerProductTools(server, client) {
  const wrap = operation => async args => {
    try { return { content: [{ type: "text", text: JSON.stringify(await operation(args)) }] }; }
    catch (error) { return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Productgegevens konden niet worden opgehaald." }] }; }
  };
  let basketQueue = Promise.resolve();
  server.registerTool("jumbo_fill_basket", {
    title: "Jumbo-winkelmandje aanvullen",
    description: "Ensure selected SKUs reach their requested package quantities in the active online basket. Never reduces quantities or submits an order.",
    inputSchema: basketFillSchema,
  }, async (args, context) => {
    const operation = basketQueue.then(() => fillBasket(client, args, context.signal));
    basketQueue = operation.then(() => undefined, () => undefined);
    try { return { content: [{ type: "text", text: JSON.stringify(await operation) }] }; }
    catch (error) { return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Het Jumbo-mandje kon niet worden aangevuld." }] }; }
  });
  server.registerTool("jumbo_get_products", { title: "Jumbo-productgegevens", description: "Read real catalogue product names, pack sizes, prices and availability by SKU.", annotations: { readOnlyHint: true }, inputSchema: z.object({ skus: z.array(skuSchema).min(1).max(25) }) }, wrap(args => getProducts(client, args)));
  server.registerTool("jumbo_search_catalog", { title: "Jumbo-producten kiezen", description: "Search real products and include pack sizes, prices and availability.", annotations: { readOnlyHint: true }, inputSchema: z.object({ query: z.string().min(1).max(120) }) }, wrap(args => searchCatalog(client, args)));
  server.registerTool("jumbo_read_shopping_list", { title: "Jumbo-lijst met productnamen", description: "Read fresh shopping-list entries, resolve names and identify IDs also reported as basket lines.", annotations: { readOnlyHint: true }, inputSchema: z.object({}) }, wrap(async () => readShoppingListEvidence(client)));
}
