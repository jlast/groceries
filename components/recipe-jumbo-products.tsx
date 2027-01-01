"use client";

import { useEffect, useState } from "react";
import { ChevronRight, LoaderCircle } from "lucide-react";
import type { JumboProduct } from "@/lib/jumbo-products";
import type { ProductMatch } from "@/lib/jumbo-matching";
import { numberLabel, unitLabels } from "@/lib/locale";
import { Modal } from "./forms";
import { JumboProductPhoto } from "./jumbo-product-photo";

export function RecipeJumboProducts({ recipeId, title, saved, choose, close }: {
  recipeId: string; title: string; saved?: Record<string, JumboProduct>;
  choose: (match: ProductMatch) => void; close: () => void;
}) {
  const [matches, setMatches] = useState<ProductMatch[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/jumbo", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operation: "recipeSuggestions", recipeId }), signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (!controller.signal.aborted) setMatches(result.matches);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error && failure.message ? failure.message : "Producten konden niet worden opgehaald.");
      }
    }
    void load();
    return () => controller.abort();
  }, [recipeId, attempt]);

  const rows = matches?.map(match => ({
    match, product: saved?.[match.key] ?? (match.candidates.length ? match.selected : null),
  }));
  const remaining = rows?.filter(row => !row.product).length ?? 0;
  return <Modal title="Jumbo-producten" close={close}>
    <p className="recipe-options-title">{title}</p>
    {!matches && !error && <p className="product-picker-loading" role="status"><LoaderCircle size={17} className="spin" />Producten zoeken bij Jumbo…</p>}
    {error && <>
      <p className="error" role="alert">{error}</p>
      <button className="button" type="button" onClick={() => { setError(""); setAttempt(current => current + 1); }}>Opnieuw zoeken</button>
    </>}
    {rows && (rows.length ? <>
      <p className="form-note">{remaining ? `Nog ${remaining} ${remaining === 1 ? "product" : "producten"} te kiezen.` : "Alle producten zijn gekozen."}</p>
      <ul className="product-picker-results recipe-product-list">
        {rows.map(({ match, product }) => <li key={match.key}>
          <button type="button" className="product-option recipe-product-option" aria-label={`Jumbo-product ${product ? "wijzigen" : "kiezen"} voor ${match.ingredient.name}`} onClick={() => choose(match)}>
            <JumboProductPhoto image={product?.image} />
            <span className="product-option-copy">
              <strong>{match.ingredient.name} <span className="recipe-product-amount">{numberLabel(match.ingredient.amount)} {unitLabels[match.ingredient.unit]}</span></strong>
              <span className={product ? "recipe-product-title" : "recipe-product-choose"}>{product?.title ?? "Kies een product"}</span>
              {product?.pack_size && <small>{product.pack_size}</small>}
            </span>
            <ChevronRight className="recipe-product-arrow" size={18} aria-hidden="true" />
          </button>
        </li>)}
      </ul>
    </> : <p className="form-note">Voor dit recept staat alles al standaard in huis.</p>)}
  </Modal>;
}
