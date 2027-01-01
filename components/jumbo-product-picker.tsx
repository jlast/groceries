"use client";
import { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, Search } from "lucide-react";
import type { Ingredient } from "@/lib/schema";
import { jumboProductResultsSchema, type JumboProduct } from "@/lib/jumbo-products";
import { euroLabel } from "@/lib/jumbo-basket";
import { numberLabel, unitLabels } from "@/lib/locale";
import { Modal } from "./forms";
import { JumboProductPhoto } from "./jumbo-product-photo";
import { rankJumboProducts } from "@/lib/jumbo-matching";

export function JumboProductPicker({ item, selected, preferredSku, revision, select, close, initialProducts, explanation, allowClear = true }: {
  item: Ingredient; selected?: JumboProduct; revision: number;
  preferredSku?: string;
  select: (sku: string | null, revision: number) => Promise<void>; close: () => void;
  initialProducts?: JumboProduct[]; explanation?: string; allowClear?: boolean;
}) {
  const [query, setQuery] = useState(item.name);
  const [result, setResult] = useState<{ query: string; products: JumboProduct[] } | null>(null);
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const [baseRevision] = useState(revision);
  const controller = useRef<AbortController | null>(null);
  async function search(text: string) {
    controller.current?.abort();
    const request = new AbortController(); controller.current = request;
    setLoading(true); setError(""); setResult(null);
    try {
      const response = await fetch("/api/jumbo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation: "productOptions", query: text }), signal: request.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Jumbo-producten konden niet worden gezocht.");
      if (!request.signal.aborted) setResult({ query: text, products: jumboProductResultsSchema.parse(result).products });
    } catch (failure) { if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : "Zoeken is niet gelukt."); }
    finally { if (!request.signal.aborted) setLoading(false); }
  }
  useEffect(() => { if (initialProducts) { setResult({ query: item.name, products: initialProducts }); setLoading(false); } else void search(item.name); return () => controller.current?.abort(); }, [item.name, initialProducts]);
  async function choose(sku: string | null) {
    setSaving(true); setError("");
    try { await select(sku, baseRevision); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Het product kon niet worden gekozen."); }
    finally { setSaving(false); }
  }
  const options = result ? rankJumboProducts(result.query, result.products, item, preferredSku) : [];
  return <Modal title="Jumbo-product kiezen" close={close}>
    <p className="product-picker-intro">Voor <strong>{item.name}</strong> heb je {numberLabel(item.amount)} {unitLabels[item.unit]} nodig. Kies een passend product en controleer de verpakking.</p>
    {explanation && <p className="product-picker-intro">{explanation}</p>}
    <form className="product-picker-search" onSubmit={event => { event.preventDefault(); void search(query); }}>
      <label className="search-field"><Search size={16} /><input aria-label="Jumbo-product zoeken" value={query} onChange={event => setQuery(event.target.value)} required maxLength={120} /></label>
      <button className="button" disabled={saving || !query.trim()}>Zoeken</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {loading ? <p className="product-picker-loading" role="status"><LoaderCircle size={17} className="spin" />Producten zoeken bij Jumbo…</p> : <div className="product-picker-results">
      {!options.length && !error && <p className="form-note">Geen passende producten gevonden. Probeer een andere zoekterm.</p>}
      {options.map(({ product, alternative }) => <button type="button" key={product.sku} className={`product-option ${selected?.sku === product.sku ? "selected" : ""}`} aria-label={`Kies ${product.title}`} disabled={saving || !product.is_available} onClick={() => void choose(product.sku)}>
        <JumboProductPhoto image={product.image} /><span className="product-option-copy"><strong>{product.title}</strong>{product.pack_size && <small>{product.pack_size}</small>}<small>{!product.is_available ? "Niet beschikbaar" : selected?.sku === product.sku ? "Gekozen product" : alternative ? "Alternatief" : "Beschikbaar bij Jumbo"}</small></span><span className="product-option-price">{product.promo_price != null && product.price != null && product.promo_price < product.price && <del>{euroLabel(product.price)}</del>}<strong>{euroLabel(product.promo_price ?? product.price)}</strong>{selected?.sku === product.sku && <Check size={15} />}</span>
      </button>)}
    </div>}
    {selected && allowClear && <button type="button" className="text-button product-picker-clear" disabled={saving} onClick={() => void choose(null)}>Productkeuze vergeten</button>}
    {saving && <p className="form-note" role="status">Productkeuze opslaan…</p>}
  </Modal>;
}
