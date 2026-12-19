import { CalendarDays, Check, Clock3, LoaderCircle, Sparkles, X } from "lucide-react";
import type { State } from "@/lib/db";
import type { MenuRun } from "@/lib/menu-schema";
import { localDateTime, menuProfile } from "@/lib/delivery";
import { plusDays } from "@/lib/planning";
import { dayLabels, numberLabel, unitLabels } from "@/lib/locale";

export function MenuPlanningPanel({ data, week, run, busy, generating, error, generate, accept, dismiss }: {
  data: State & { aiConfigured: boolean }; week: string; run?: MenuRun; busy: boolean; generating: boolean; error: string;
  generate: () => void; accept: (id: string) => void; dismiss: (id: string) => void;
}) {
  const dates = Array.from({ length: 7 }, (_, index) => plusDays(week, index));
  const today = localDateTime(new Date(), data.settings.timezone).date;
  const meals = data.meals.filter(meal => meal.slot === "dinner" && dates.includes(meal.date));
  const proposals = (data.menuProposals ?? []).filter(proposal => proposal.week === week && proposal.date >= today && proposal.profile === menuProfile(data.settings) && !meals.some(meal => meal.date === proposal.date)).sort((a, b) => a.date.localeCompare(b.date));
  const open = dates.filter(date => date >= today && !meals.some(meal => meal.date === date) && !proposals.some(proposal => proposal.date === date));
  const running = run?.status === "running" && run.lease_until > Date.now();
  const failure = error || (run?.status === "failed" ? run.message : "");
  const dateLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "short" });
  return <section className="panel menu-planning-panel" aria-labelledby="menu-planning-title" aria-busy={busy || generating || running}>
    <div className="section-heading"><div><span className="eyebrow">JOUW RECEPTEN, JOUW WEEK</span><h2 id="menu-planning-title">Je avondmenu</h2><p>{meals.length} van de 7 avonden ingepland · {proposals.length} {proposals.length === 1 ? "receptvoorstel" : "receptvoorstellen"}</p></div><button className="button primary small" disabled={!data.aiConfigured || busy || generating || running || !open.length} onClick={generate}>{generating || running ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{generating || running ? "Menu samenstellen…" : "Vul lege dagen"}</button></div>
    <p className="menu-planning-description">De planner vult komende, lege avonden met passende recepten uit je receptenboek. Bestaande keuzes blijven staan. Bij te weinig recepten krijg je nieuwe voorstellen.</p>
    <div className="menu-planning-status"><CalendarDays size={15} /><span>Bezorgweek vanaf {dayLabels[data.settings.deliveryDay].toLowerCase()}. {data.settings.menuAutomationEnabled ? `Automatisch op ${dayLabels[data.settings.preparationDay].toLowerCase()} om ${data.settings.preparationTime} (${data.settings.timezone}).` : "Automatisch invullen kun je aanzetten bij Huishouden."}</span></div>
    {!data.aiConfigured && <p className="form-note">Voeg OPENAI_API_KEY toe om een menu te laten samenstellen. Je kunt zelf maaltijden blijven plannen.</p>}
    {run?.finished_at && !failure && <p className="form-note">Laatst samengesteld: {new Date(run.finished_at).toLocaleString("nl-NL", { timeZone: data.settings.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.</p>}
    {failure && <p className="error menu-planning-error" role="alert">{failure}</p>}
    {!!proposals.length && <div className="menu-proposals">{proposals.map(proposal => <article className="menu-proposal" key={proposal.id}>
      <span className="eyebrow">VOORSTEL · {dateLabel(proposal.date)}</span><h3>{proposal.recipe.title}</h3><div className="recipe-meta"><Clock3 size={13} />{proposal.recipe.minutes} min · {proposal.recipe.servings} porties</div><p>{proposal.reason}</p>{proposal.prepDate && <p>Voorbereiden op {dateLabel(proposal.prepDate)}. Op de eetdag opwarmen.</p>}
      <details><summary>Ingrediënten en bereiding</summary><ul>{proposal.recipe.ingredients.map((ingredient, index) => <li key={index}>{numberLabel(ingredient.amount)} {unitLabels[ingredient.unit]} {ingredient.name}</li>)}</ul><p className="menu-proposal-instructions">{proposal.recipe.instructions}</p></details>
      <div className="menu-proposal-actions"><button className="button small primary" disabled={busy || generating || running} onClick={() => accept(proposal.id)}><Check size={15} />Bewaar en plan in</button><button className="text-button inline" disabled={busy || generating || running} onClick={() => dismiss(proposal.id)}><X size={14} />Voorstel overslaan</button></div>
    </article>)}</div>}
  </section>;
}
