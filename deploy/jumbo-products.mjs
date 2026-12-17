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
export function registerProductTools(server, client) {
  const wrap = operation => async args => {
    try { return { content: [{ type: "text", text: JSON.stringify(await operation(args)) }] }; }
    catch (error) { return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Productgegevens konden niet worden opgehaald." }] }; }
  };
  server.registerTool("jumbo_get_products", { title: "Jumbo-productgegevens", description: "Read real catalogue product names, pack sizes, prices and availability by SKU.", annotations: { readOnlyHint: true }, inputSchema: z.object({ skus: z.array(skuSchema).min(1).max(25) }) }, wrap(args => getProducts(client, args)));
  server.registerTool("jumbo_search_catalog", { title: "Jumbo-producten kiezen", description: "Search real products and include pack sizes, prices and availability.", annotations: { readOnlyHint: true }, inputSchema: z.object({ query: z.string().min(1).max(120) }) }, wrap(args => searchCatalog(client, args)));
  server.registerTool("jumbo_read_shopping_list", { title: "Jumbo-lijst met productnamen", description: "Read fresh shopping-list entries, resolve names and identify IDs also reported as basket lines.", annotations: { readOnlyHint: true }, inputSchema: z.object({}) }, wrap(async () => readShoppingListEvidence(client)));
}
