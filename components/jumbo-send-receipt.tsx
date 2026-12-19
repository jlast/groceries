import { Check, CircleHelp } from "lucide-react";
import type { z } from "zod";
import type { jumboSyncResultSchema, JumboShoppingList } from "@/lib/jumbo-sync";
import { numberLabel, unitLabels } from "@/lib/locale";
import type { Ingredient } from "@/lib/schema";

export type JumboVerification = NonNullable<z.infer<typeof jumboSyncResultSchema>["verification"]>;
export function JumboSendReceipt({ verification, list, timezone }: { verification: JumboVerification; list: JumboShoppingList; timezone: string }) {
  const excluded = new Set(list.basket_derived_ids);
  return <section className="jumbo-send-receipt" aria-label="Deze verzending">
    <h4>Deze verzending: {verification.products.length} gekozen producten</h4>
    <p>Verzendcontrole via de Jumbo-API om {new Date(verification.checked_at).toLocaleTimeString("nl-NL", { timeZone: timezone, hour: "2-digit", minute: "2-digit", second: "2-digit" })}.</p>
    <ul>{verification.products.map(product => {
      const present = list.isActive && list.items.some(row => row.id && !excluded.has(row.id) && row.sku === product.sku && row.term.trim() === product.title.trim() && !row.completed);
      return <li key={product.sku} className={present ? "is-confirmed" : "is-missing"}>{present ? <Check size={15} /> : <CircleHelp size={15} />}<div>
        <strong>{product.title}</strong><span className="jumbo-receipt-status">{present ? product.before_present ? "Vóór én na deze verzending teruggelezen" : "Na deze verzending als product teruggelezen" : "Niet bevestigd in de actuele Jumbo-lijst"}</span>
        <small>Productcode: {product.sku}</small>
        {product.requirements.map((requirement, index) => <small key={index}>Gewenst in Weektable: {numberLabel(requirement.amount)} {unitLabels[requirement.unit as Ingredient["unit"]] ?? requirement.unit} {requirement.name}</small>)}
      </div></li>;
    })}</ul>
    <details>
      <summary>Jumbo-verzenddiagnostiek</summary>
      <p>Jumbo-API: {list.items.length} lijstregels. {list.basket_checked ? `${excluded.size} regel-ID’s komen ook uit het winkelmandje.` : "Regel-ID’s uit het winkelmandje konden niet worden vergeleken."}</p>
      <ul>{verification.products.map(product => {
        const action = { added: "Nieuwe regel", updated: "Regel bijgewerkt", unchanged: "Bestaande regel hergebruikt" }[product.action];
        return <li key={product.sku}>
          <div>
            <strong>{product.sku} · {action}</strong>
            {list.items.filter(row => row.sku === product.sku).map((row, index) => <small key={row.id ?? index}>
              {row.id ? `Regel …${row.id.slice(-6)}` : "Regel zonder ID"} · {row.term.trim() === product.title.trim() ? "Productnaam komt overeen" : row.term.trim() ? "Afwijkende productnaam" : "Leeg tekstveld"} · {row.completed ? "Afgevinkt" : "Open"}{row.id && excluded.has(row.id) ? " · Ook in mandje" : ""}
            </small>)}
          </div>
        </li>;
      })}</ul>
    </details>
    <p>De Jumbo-API heeft de productnamen en productcodes teruggegeven. Controleer in de Jumbo-app of de producten zichtbaar zijn.</p>
  </section>;
}
