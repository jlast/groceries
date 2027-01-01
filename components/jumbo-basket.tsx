import { ExternalLink, LoaderCircle, RefreshCw, ShoppingBasket } from "lucide-react";
import { euroAmountToCents, euroLabel, type JumboBasketData } from "@/lib/jumbo-basket";
import { numberLabel } from "@/lib/locale";
import { JumboProductPhoto } from "./jumbo-product-photo";

export function JumboBasket({ basket, busy, error, refresh }: { basket: JumboBasketData | null; busy: boolean; error: string; refresh: () => void }) {
  const count = basket?.total_product_count ?? basket?.lines.reduce((total, line) => total + line.quantity, 0) ?? 0;
  const lineSum = basket?.lines.every(line => line.line_total != null) ? basket.lines.reduce((total, line) => total + Math.round(line.line_total!), 0) : null;
  return <section className="panel jumbo-basket-panel" aria-labelledby="jumbo-basket-title" aria-busy={busy}>
    <header className="basket-heading"><div><span className="eyebrow">RECHTSTREEKS UIT JE JUMBO-ACCOUNT</span><h2 id="jumbo-basket-title">Je Jumbo-winkelmandje</h2>{basket && <p>{basket.lines.length} {basket.lines.length === 1 ? "verschillend product" : "verschillende producten"} · {numberLabel(count)} {count === 1 ? "artikel" : "artikelen"}</p>}</div><button type="button" className="button small" disabled={busy} onClick={refresh} aria-label="Winkelmandje vernieuwen"><RefreshCw size={15} />Vernieuwen</button></header>
    {busy && <p className="basket-loading" role="status"><LoaderCircle size={18} className="spin" />Je winkelmandje ophalen…</p>}
    {error && <p className="alert error" role="alert">{error}</p>}
    {!busy && !error && basket && (basket.lines.length ? <>
      <div className="basket-content"><ul className="basket-lines" aria-label="Producten in je Jumbo-winkelmandje">{basket.lines.map((line, index) => {
        const unit = line.promo_price ?? line.unit_price;
        const discounted = line.promo_price != null && line.unit_price != null && line.promo_price < line.unit_price;
        return <li className="basket-line" key={`${line.id ?? line.sku ?? index}-${index}`}>
          <span className="basket-quantity" aria-label={`Aantal: ${numberLabel(line.quantity)}`}>{numberLabel(line.quantity)}×</span>
          <div className="basket-product"><JumboProductPhoto image={line.image} /><div className="basket-product-copy">
            <h3>{line.title || "Productgegevens niet beschikbaar"}</h3>
            <p className="basket-unit-price">{discounted && <del aria-label="Normale prijs">{euroLabel(line.unit_price)}</del>}<span>{unit == null ? "Prijs niet beschikbaar" : `${euroLabel(unit)} per eenheid`}</span></p>
            {line.promotions.length > 0 && <div className="basket-promotions">{line.promotions.map((promotion, i) => <span className="pill green" key={`${promotion}-${i}`}>{promotion}</span>)}</div>}
          </div></div>
          <strong className="basket-line-total" aria-label={`Regeltotaal: ${euroLabel(line.line_total)}`}>{euroLabel(line.line_total)}</strong>
        </li>;
      })}</ul>
      <aside className="basket-summary" aria-label="Bedragen volgens Jumbo"><h3>Je overzicht</h3><dl><div><dt>Som getoonde productregels</dt><dd>{euroLabel(lineSum)}</dd></div><div><dt>Subtotaal volgens Jumbo</dt><dd>{euroLabel(euroAmountToCents(basket.subtotal))}</dd></div><div className="basket-total"><dt>Te betalen volgens Jumbo</dt><dd>{euroLabel(euroAmountToCents(basket.total_to_pay))}</dd></div></dl><p>Bedragen overgenomen van Jumbo. Je rondt je bestelling af bij Jumbo.</p><a className="button primary full" href="https://www.jumbo.com" target="_blank" rel="noreferrer">Verder bij Jumbo<ExternalLink size={14} /></a></aside></div>
    </> : <div className="empty-state"><ShoppingBasket size={32} /><h3>Je winkelmandje is nog leeg.</h3><p>Producten die je bij Jumbo toevoegt, verschijnen hier zodra je vernieuwt.</p></div>)}
  </section>;
}
