"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HouseholdInvite } from "./household-invite";
import { ArrowDown, ArrowRight, BookOpen, CalendarDays, Check, CheckCheck, ChevronLeft, ChevronRight, CircleHelp, Clock3, CookingPot, ExternalLink, Leaf, LoaderCircle, LogOut, MessageCircle, Plus, Search, Send, Settings2, ShoppingBasket, Sparkles, Sprout, Trash2, Users, X } from "lucide-react";
import type { State } from "@/lib/db";
import type { Action } from "@/lib/actions";
import type { Ingredient, Meal, Recipe } from "@/lib/schema";
import { ingredientKey, plusDays, shoppingForWeek } from "@/lib/planning";
import { deliveryWeekStart, localDateTime } from "@/lib/delivery";
import type { MenuRun } from "@/lib/menu-schema";
import { MenuPlanningPanel } from "./menu-planning-panel";
import { NotificationSettings } from "./notification-settings";
import type { ProductMatch } from "@/lib/jumbo-matching";
import type { RecipeImage } from "@/lib/recipe-images";
import { ItemForm, Modal, RecipeForm, SettingsForm } from "./forms";
import { dayLabels, mealLabels, numberLabel, unitLabels } from "@/lib/locale";
import { jumboBasketSchema, type JumboBasketData } from "@/lib/jumbo-basket";
import { JumboBasket } from "./jumbo-basket";
import { jumboShoppingListSchema, type JumboShoppingList } from "@/lib/jumbo-sync";
import { JumboProductPicker } from "./jumbo-product-picker";

type Tab = "week" | "recipes" | "shopping" | "household";
type AppState = State & { revision: number; member: { id: string; name: string }; members: { id: string; name: string }[]; messages: { id: number; role: string; content: string }[]; aiConfigured: boolean; aiModel: string; usage: { input: number; output: number }; aiLimits: { input: number; output: number }; menuRuns?: MenuRun[]; recipeImages?: Record<string, RecipeImage>; imageUsage?: { count: number; limit: number } };
type JumboStatus = { connected: boolean; configured: boolean; tools: string[] };
type JumboOperation = { operation: "basket" | "list" } | { operation: "search"; query: string } | { operation: "syncBasket"; week: string; revision: number };
type Dialog = { kind: "recipe"; recipe?: Recipe } | { kind: "meal"; date: string; slot: Meal["slot"]; meal?: Meal } | { kind: "item"; pantry: boolean } | null;
const slots = ["breakfast", "lunch", "dinner", "snack"] as const;
const slotIcons = { breakfast: "☀", lunch: "◐", dinner: "☾", snack: "✳" };
const foodIcons: Record<string, string> = { breakfast: "🥣", lunch: "🥙", dinner: "🍋", snack: "🍎" };
const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00`).toLocaleDateString("nl-NL", options);

async function request(path: string, body?: unknown) {
  const response = await fetch(path, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (response.status === 401) location.reload();
  if (!response.ok) throw new Error(data.error || "Er ging iets mis. Probeer het opnieuw.");
  return data;
}

export default function HouseholdApp() {
  const [data, setData] = useState<AppState | null>(null), [tab, setTab] = useState<Tab>("week"), [selectedWeek, setWeek] = useState<string | null>(null);
  const week = selectedWeek ?? deliveryWeekStart(new Date(), data?.settings.deliveryDay ?? 1, data?.settings.timezone ?? "Europe/Amsterdam");
  const [dialog, setDialog] = useState<Dialog>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(true), [chatText, setChatText] = useState(""), [chatBusy, setChatBusy] = useState(false), [chatError, setChatError] = useState("");
  const [recipeSearch, setRecipeSearch] = useState(""), [recipeFilter, setRecipeFilter] = useState("all");
  const [jumbo, setJumbo] = useState<JumboStatus | null>(null), [jumboError, setJumboError] = useState(""), [jumboBusy, setJumboBusy] = useState(false), [jumboResult, setJumboResult] = useState<unknown>(null), [productQuery, setProductQuery] = useState("");
  const [basket, setBasket] = useState<JumboBasketData | null>(null), [jumboOperationType, setJumboOperationType] = useState<JumboOperation["operation"] | null>(null);
  const [jumboList, setJumboList] = useState<JumboShoppingList | null>(null);
  const [productItem, setProductItem] = useState<Ingredient | null>(null);
  const [menuBusy, setMenuBusy] = useState(false), [menuError, setMenuError] = useState("");
  const [menuRequestWeek, setMenuRequestWeek] = useState<string | null>(null);
  const [productSend, setProductSend] = useState<{ token: number; week: string; revision: number; pending: ProductMatch[] } | null>(null);
  const productFlowToken = useRef(0);
  const [productProgress, setProductProgress] = useState("");
  const chatMessages = useRef<HTMLDivElement>(null);
  const [imagePending, setImagePending] = useState<Record<string, boolean>>({});
  const basketRef = useRef<HTMLDivElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const dialogRevision = useRef<number | undefined>(undefined);
  const refresh = useCallback(async () => { const next = await request("/api/state"); setData(next); return next as AppState; }, []);
  useEffect(() => { refresh().catch(e => setError(e.message)); }, [refresh]);
  useEffect(() => { setChatOpen(window.matchMedia("(min-width: 1051px)").matches); }, []);
  useEffect(() => { dialogRevision.current = dialog ? data?.revision : undefined; }, [dialog]);
  useEffect(() => {
    const params = new URLSearchParams(location.search), targetWeek = params.get("week");
    setWeek(targetWeek && /^\d{4}-\d{2}-\d{2}$/.test(targetWeek) && !Number.isNaN(Date.parse(targetWeek)) ? targetWeek : null); setMenuError("");
  }, [data?.settings.deliveryDay, data?.settings.timezone]);
  useEffect(() => { const target = new URLSearchParams(location.search).get("tab"); if (target === "week" || target === "shopping" || target === "household") setTab(target); }, []);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible" && tab !== "household" && !dialog && !productItem && !busy && !chatBusy && !menuBusy && !jumboBusy && !productSend) refresh().catch(() => {}); }, 30000);
    return () => clearInterval(timer);
  }, [refresh, dialog, productItem, busy, chatBusy, menuBusy, jumboBusy, productSend, tab]);
  useEffect(() => { setMenuError(""); }, [week]);
  useEffect(() => { request("/api/jumbo").then(setJumbo).catch(e => setJumboError(e.message)); }, []);
  useEffect(() => {
    if (!Object.values(data?.recipeImages ?? {}).some(image => image.status === "running")) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh().catch(() => {}); }, 2000);
    return () => clearInterval(timer);
  }, [data?.recipeImages, refresh]);
  useEffect(() => {
    if (!chatOpen) return;
    const frame = requestAnimationFrame(() => { const messages = chatMessages.current; if (messages) messages.scrollTop = messages.scrollHeight; });
    return () => cancelAnimationFrame(frame);
  }, [chatOpen, data?.messages.length, chatBusy]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(""), 5000); return () => clearTimeout(timer); }, [notice]);
  useEffect(() => { if (jumboOperationType === "basket" && (basket || jumboError)) basketRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [basket, jumboError, jumboOperationType]);

  async function act(action: Action, close = false, revision?: number) {
    if (!data) return; setBusy(true); setError("");
    try { const result = await request("/api/state", { revision: revision ?? data.revision, action }); await refresh(); if (close) setDialog(null); return result.revision as number; }
    catch (e) { setError(e instanceof Error ? e.message : "Opslaan is niet gelukt."); throw e; }
    finally { setBusy(false); }
  }
  // Event handlers swallow only after displaying the error, avoiding unhandled promise rejections.
  const save = async (action: Action, revision?: number) => { try { const saved = await act(action, true, revision ?? dialogRevision.current); setNotice("Opgeslagen. Je huishouden is weer up-to-date."); return saved; } catch { return undefined; } };
  const change = (action: Action) => { void act(action).catch(() => {}); };
  async function sendChat(text = chatText) {
    if (!text.trim() || !data || chatBusy) return;
    setChatBusy(true); setChatError(""); setChatText("");
    try { await request("/api/chat", { text, week, revision: data.revision }); await refresh(); }
    catch (e) { setChatError(e instanceof Error ? e.message : "Chatten is niet gelukt."); setChatText(text); await refresh().catch(() => {}); }
    finally { setChatBusy(false); }
  }
  async function jumboOperation(body: JumboOperation) {
    if (body.operation === "syncBasket") { await prepareAndSendProducts(body.week, body.revision); return; }
    setJumboBusy(true); setJumboError(""); setNotice(""); setJumboResult(null); setBasket(null); setJumboList(null); setJumboOperationType(body.operation);
    try {
      const result = await request("/api/jumbo", body);
      if (body.operation === "basket") {
        const parsed = jumboBasketSchema.safeParse(result);
        if (!parsed.success) throw new Error("Het winkelmandje bevat onverwachte gegevens. Probeer het opnieuw op te halen.");
        setBasket(parsed.data);
      } else if (body.operation === "list") setJumboList(jumboShoppingListSchema.parse(result));
      else setJumboResult(result);
    }
    catch (e) { setJumboError(e instanceof Error ? e.message : "Het verzoek aan Jumbo is niet gelukt."); }
    finally { setJumboBusy(false); }
  }
  async function chooseProduct(sku: string | null, revision: number) {
    if (!productItem) return;
    if (productSend && !sku) throw new Error("Kies een echt product of sluit het venster om het versturen te annuleren.");
    const saved = await request("/api/jumbo", { operation: "selectProduct", ingredient: { name: productItem.name, unit: productItem.unit }, sku, revision });
    await refresh();
    if (productSend && productSend.token !== productFlowToken.current) return;
    setProductItem(null);
    if (productSend) {
      const remaining = productSend.pending.slice(1);
      if (remaining.length) { setProductSend({ ...productSend, revision: saved.revision, pending: remaining }); setProductItem(remaining[0].ingredient); }
      else { const targetWeek = productSend.week; setProductSend(null); await sendChosenProducts(targetWeek, saved.revision); }
    } else setNotice(sku ? "Jumbo-product gekozen. Je keuze wordt gebruikt bij het versturen." : "Productkeuze gewist. Bij het versturen zoeken we opnieuw een passend product.");
  }
  async function sendChosenProducts(targetWeek: string, revision: number) {
    setJumboBusy(true); setProductProgress("Echte producten versturen…"); setJumboOperationType("syncBasket");
    try {
      const result = await request("/api/jumbo", { operation: "syncBasket", week: targetWeek, revision });
      setBasket(jumboBasketSchema.parse(result.basket));
      setJumboOperationType("basket");
      setNotice(result.added ? `Jumbo-mandje aangevuld met ${result.added} ${result.added === 1 ? "verpakking" : "verpakkingen"}.` : "De gewenste aantallen staan al in je Jumbo-mandje.");
    }
    catch (failure) { setJumboError(failure instanceof Error ? failure.message : "Producten konden niet worden verstuurd."); }
    finally { setJumboBusy(false); setProductProgress(""); }
  }
  async function prepareAndSendProducts(targetWeek: string, revision: number) {
    if (jumboBusy) return;
    const token = ++productFlowToken.current;
    setJumboBusy(true); setJumboError(""); setNotice(""); setJumboList(null); setBasket(null); setJumboResult(null); setJumboOperationType("syncBasket");
    setProductProgress("Passende producten zoeken…");
    try {
      const pending: ProductMatch[] = []; let offset: number | null = 0;
      while (offset !== null) {
        const result: { revision: number; matches: ProductMatch[]; total: number; next_offset: number | null } = await request("/api/jumbo", { operation: "prepareProducts", week: targetWeek, revision, offset });
        revision = result.revision; pending.push(...result.matches.filter(match => !match.selected));
        setProductProgress(`Producten zoeken: ${Math.min(offset + 5, result.total)} van ${result.total}`); offset = result.next_offset;
        await refresh();
      }
      if (pending.length) { setProductSend({ token, week: targetWeek, revision, pending }); setProductItem(pending[0].ingredient); }
      else await sendChosenProducts(targetWeek, revision);
    } catch (failure) { setProductSend(null); setJumboError(failure instanceof Error ? failure.message : "Producten konden niet worden gezocht."); }
    finally { setJumboBusy(false); setProductProgress(""); }
  }
  async function generateMenu() {
    if (!data || menuBusy) return;
    setMenuBusy(true); setMenuRequestWeek(week); setMenuError(""); setNotice("");
    try { const result = await request("/api/menu", { week, revision: data.revision }); await refresh(); setNotice(`Menu vanaf ${dateLabel(result.week, { day: "numeric", month: "short" })}: ${result.message}`); }
    catch (failure) { setMenuError(failure instanceof Error ? failure.message : "Het menu kon niet worden samengesteld."); await refresh().catch(() => {}); }
    finally { setMenuBusy(false); }
  }
  async function makeRecipeImage(recipeId: string, regenerate: boolean) {
    setImagePending(current => ({ ...current, [recipeId]: true })); setError("");
    try { await request(`/api/recipes/${encodeURIComponent(recipeId)}/image`, { regenerate }); await refresh(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "De afbeelding kon niet worden gemaakt."); }
    finally { setImagePending(current => ({ ...current, [recipeId]: false })); }
  }

  if (!data) return <main className="loading-screen"><span className="brand"><Leaf />weektable.</span>{error ? <><p className="error">{error}</p><button className="button" onClick={() => refresh().catch(e => setError(e.message))}>Opnieuw proberen</button></> : <LoaderCircle className="spin" />}</main>;
  const days = Array.from({ length: 7 }, (_, i) => plusDays(week, i));
  const today = localDateTime(new Date(), data.settings.timezone).date;
  const weekMeals = data.meals.filter(m => days.includes(m.date));
  const prepMeals = data.meals.filter(meal => meal.prepDate && days.includes(meal.prepDate));
  type PrepBatch = { recipe: Recipe; servings: number; eatDates: string[] };
  const prepByDate = new Map<string, Map<string, PrepBatch>>();
  for (const meal of prepMeals) {
    const recipe = data.recipes.find(item => item.id === meal.recipeId);
    if (!recipe || !meal.prepDate) continue;
    const batches = prepByDate.get(meal.prepDate) ?? new Map<string, PrepBatch>();
    const batch = batches.get(recipe.id) ?? { recipe, servings: 0, eatDates: [] };
    batch.servings += meal.servings;
    if (!batch.eatDates.includes(meal.date)) batch.eatDates.push(meal.date);
    batches.set(recipe.id, batch);
    prepByDate.set(meal.prepDate, batches);
  }
  for (const meal of weekMeals) {
    if (meal.prepDate) continue;
    const batch = prepByDate.get(meal.date)?.get(meal.recipeId);
    if (!batch) continue;
    batch.servings += meal.servings;
    if (!batch.eatDates.includes(meal.date)) batch.eatDates.push(meal.date);
  }
  const shopping = [...shoppingForWeek(weekMeals, data.recipes, data.settings.essentials, data.pantry), ...data.manualItems].map(i => ({ ...i, completed: !!data.checked[`${week}|${i.id}`] }));
  const completed = shopping.filter(i => i.completed).length;
  const filteredRecipes = data.recipes.filter(r => (recipeFilter === "all" || r.meal === recipeFilter) && `${r.title} ${r.tags.join(" ")}`.toLowerCase().includes(recipeSearch.toLowerCase()));
  const currentWeek = week === deliveryWeekStart(new Date(), data.settings.deliveryDay, data.settings.timezone);
  const nav = [{ id: "week" as const, label: "Onze week", icon: CalendarDays }, { id: "recipes" as const, label: "Receptenboek", icon: BookOpen }, { id: "shopping" as const, label: "Boodschappenlijst", icon: ShoppingBasket }, { id: "household" as const, label: "Huishouden", icon: Settings2 }];
  const titles = { week: "Hier begint een fijne week.", recipes: "Wat je graag op tafel zet.", shopping: "Een handig lijstje. Een fijnere week.", household: "Helemaal op jouw huishouden afgestemd." };
  return <div className={`app-shell ${chatOpen ? "with-chat" : ""}`}>
    <aside className="sidebar"><a href="/" className="brand"><span className="brand-icon"><Leaf size={21} /></span>weektable<span className="brand-dot">.</span></a><div className="household-label"><span className="avatar-stack">{data.members.slice(0, 3).map((m, i) => <span key={m.id} style={{ zIndex: 3 - i }}>{m.name[0].toUpperCase()}</span>)}</span><div><strong>{data.settings.name}</strong><small>{data.members.length} aan tafel</small></div></div><div className="nav-caption">ELKE DAG GOED GEREGELD</div><nav>{nav.map(item => <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => { setTab(item.id); setError(""); }}><item.icon size={19} /><span>{item.label}</span>{item.id === "shopping" && shopping.length > 0 && <span className="nav-count">{shopping.length - completed}</span>}</button>)}</nav><div className="sidebar-note"><Sprout size={24} /><p>Een beetje minder plannen.<br /><strong>Een beetje meer genieten.</strong></p><span>Week voor week.</span></div><div className="sidebar-bottom"><span className={`connection-dot ${jumbo?.connected ? "online" : ""}`} /><span>{jumbo?.connected ? "Jumbo MCP verbonden" : "Jumbo niet verbonden"}</span><button aria-label="Verbindingsinstellingen openen" className="icon-button" onClick={() => setTab("shopping")}><ChevronRight size={14} /></button></div><div className="member-bar"><span className="member-avatar">{data.member.name[0].toUpperCase()}</span><div><strong>{data.member.name}</strong><small>Lid van het huishouden</small></div><button aria-label="Uitloggen" className="icon-button" onClick={async () => { try { await request("/api/auth", { mode: "logout" }); location.reload(); } catch (e) { setError((e as Error).message); } }}><LogOut size={17} /></button></div></aside>
    <div className="main-shell"><header className="topbar"><div><span className="breadcrumb">Ons huishouden</span><ChevronRight size={13} /><strong>{nav.find(n => n.id === tab)?.label}</strong></div><div><span className="shared-label"><Users size={15} />Gedeeld met je huishouden</span><button className={`button small ${chatOpen ? "chat-active" : ""}`} onClick={() => setChatOpen(!chatOpen)}><Sparkles size={16} /><span>Keukenassistent</span></button></div></header>
    <main className="main-content"><div className="page-heading"><div><span className="eyebrow">{tab === "week" ? "MINDER NADENKEN. MEER LEKKER ETEN." : tab === "recipes" ? "JE PERSOONLIJKE VERZAMELING" : tab === "shopping" ? "VAN WEEKPLAN NAAR VOORRAADKAST" : "ZO WERKT JOUW HUISHOUDEN"}</span><h1>{titles[tab]}</h1><p>{tab === "week" ? "Maaltijden, boodschappen en iedereen aan tafel. Alles komt samen." : tab === "recipes" ? "Vertrouwde favorieten en nieuwe ideeën, klaar wanneer jij dat bent." : tab === "shopping" ? "Alle ingrediënten voor je maaltijden, plus wat je verder nodig hebt." : "Stel je voorkeuren één keer in. Geniet er elke week van."}</p></div>{tab === "recipes" && <button className="button primary" onClick={() => setDialog({ kind: "recipe" })}><Plus size={17} />Nieuw recept</button>}</div>
      {error && <div className="alert error" role="alert">{error}<button className="icon-button" aria-label="Melding sluiten" onClick={() => setError("")}><X size={16} /></button></div>}
      {notice && <div className="toast" role="status"><CheckCheck size={18} />{notice}</div>}
      {(tab === "week" || tab === "shopping") && <div className="week-toolbar"><div className="week-control"><button className="icon-button" aria-label="Vorige week" disabled={jumboBusy || !!productSend} onClick={() => setWeek(plusDays(week, -7))}><ChevronLeft size={18} /></button><strong>{dateLabel(week, { day: "numeric", month: "short" })} – {dateLabel(days[6], { day: "numeric", month: "short" })}</strong><button className="icon-button" aria-label="Volgende week" disabled={jumboBusy || !!productSend} onClick={() => setWeek(plusDays(week, 7))}><ChevronRight size={18} /></button>{currentWeek ? <span className="pill muted">Deze bezorgweek</span> : <button className="text-button inline" disabled={jumboBusy || !!productSend} onClick={() => setWeek(null)}>Deze bezorgweek</button>}</div><span className="timezone-label">{data.settings.timezone}</span></div>}
      {tab === "week" && <>
        <section className="week-hero"><div className="hero-copy"><span className="hero-kicker"><span />RUIMTE VOOR EEN FIJNE WEEK</span><h2>Een plan voor de week.<br /><em>Tijd voor al het andere.</em></h2><p>Begin met een favoriet recept, of vraag je keuken-<br className="desktop-break" />assistent om mee te denken.</p><button className="button primary" onClick={() => setDialog({ kind: "meal", date: week, slot: "dinner" })}><Plus size={17} />Maaltijd plannen<ArrowRight size={16} /></button></div><div className="table-art" aria-hidden="true"><div className="art-napkin" /><div className="art-fork">╎</div><div className="art-plate"><div className="art-food"><span>🌿</span><span>🍋</span><span>🥬</span><span>🍅</span><span>🥑</span></div></div><div className="art-note">een beetje<br /><em>meer samen</em><span>♡</span></div></div></section>
        <div className="stats-row"><div><span className="stat-icon sage"><CookingPot size={20} /></span><div><strong>{weekMeals.length}<small> / 28</small></strong><span>Maaltijden gepland</span></div></div><div><span className="stat-icon sand"><ShoppingBasket size={20} /></span><div><strong>{shopping.length - completed}<small> producten</small></strong><span>Op je boodschappenlijst</span></div></div><div><span className="stat-icon peach"><Users size={20} /></span><div><strong>{data.settings.people}<small> porties</small></strong><span>Elke dag samen aan tafel</span></div></div></div>
        <MenuPlanningPanel data={data} week={week} run={data.menuRuns?.find(run => run.week === week)} busy={busy || chatBusy || (menuBusy && menuRequestWeek !== week)} generating={menuBusy && menuRequestWeek === week} error={menuRequestWeek === week ? menuError : ""} generate={() => void generateMenu()} accept={id => change({ type: "acceptMenuProposal", id })} dismiss={id => change({ type: "dismissMenuProposal", id })} />
        <section className="planner-section"><div className="section-heading"><div><h2>Wat eten we deze bezorgweek?</h2><p>Een flexibel plan voor elke dag. Pas aan wat je wilt, wanneer je wilt.</p></div><button className="button small" onClick={() => setDialog({ kind: "meal", date: week, slot: "dinner" })}><Plus size={15} />Maaltijd toevoegen</button></div><div className="planner-scroll"><div className="planner-grid"><div className="planner-corner" />{days.map(date => <div className={`day-heading ${date === today ? "today" : ""}`} key={date}><span>{dateLabel(date, { weekday: "short" })}</span><strong>{dateLabel(date, { day: "numeric" })}</strong></div>)}{prepByDate.size > 0 && <div className="planner-row">
          <div className="slot-label prep-label">Voorbereiden</div>
          {days.map(date => {
            const batches = prepByDate.get(date);
            return batches ? <section key={date} className="planner-prep-cell" aria-label={`Voorbereiden op ${dateLabel(date, { weekday: "long", day: "numeric", month: "long" })}`}>
              {[...batches.values()].map(({ recipe, servings, eatDates }) => <button key={recipe.id} type="button" className="planner-prep-recipe" onClick={() => setDialog({ kind: "recipe", recipe })}>
                <strong>{recipe.title}</strong>
                <span>{servings} {servings === 1 ? "portie" : "porties"} · voor {eatDates.toSorted().map(day => dateLabel(day, { weekday: "long" })).join(" en ")}</span>
              </button>)}
            </section> : <div key={date} aria-hidden="true" />;
          })}
        </div>}{slots.map(slot => <div className="planner-row" key={slot}><div className="slot-label"><span>{slotIcons[slot]}</span>{mealLabels[slot]}</div>{days.map(date => { const meal = weekMeals.find(m => m.date === date && m.slot === slot); const recipe = data.recipes.find(r => r.id === meal?.recipeId); const imageId = recipe && data.recipeImages?.[recipe.id]?.image_id; return <button key={date} className={`meal-cell ${recipe ? `filled ${slot}` : ""}`} onClick={() => setDialog({ kind: "meal", date, slot, meal })} aria-label={`${date} ${mealLabels[slot]}${recipe ? `: ${recipe.title}` : ": maaltijd toevoegen"}`}>{recipe ? <>{imageId ? <img className="meal-photo" src={`/api/recipe-images/${encodeURIComponent(imageId)}`} alt="" loading="lazy" decoding="async" /> : <span className="meal-emoji">{foodIcons[slot]}</span>}<strong>{recipe.title}</strong><small>{meal?.servings} porties · {recipe.minutes} min</small>{meal?.prepDate && <small>Opwarmen · maak {dateLabel(meal.prepDate, { weekday: "long" })}</small>}</> : <Plus size={16} />}</button>; })}</div>)}</div></div><p className="planner-footnote"><Leaf size={14} />Het hoeft niet perfect. Een paar lekkere maaltijden is al een mooi begin.</p></section>
        <section className="panel next-step"><div className="little-icon"><ShoppingBasket size={21} /></div><div><h3>Je maaltijden worden je boodschappenlijst.</h3><p>Ingrediënten worden automatisch samengevoegd, rekening houdend met je voorraad.</p></div><button className="text-button inline" onClick={() => setTab("shopping")}>Bekijk de lijst<ArrowRight size={16} /></button></section>
      </>}
      {tab === "recipes" && <>
        <div className="collection-toolbar"><div className="filter-tabs">{["all" as const, ...slots].map(slot => <button key={slot} className={recipeFilter === slot ? "selected" : ""} onClick={() => setRecipeFilter(slot)}>{slot === "all" ? "Alle recepten" : mealLabels[slot]}</button>)}</div><label className="search-field"><Search size={16} /><input aria-label="Recepten zoeken" placeholder="Zoek recepten…" value={recipeSearch} onChange={e => setRecipeSearch(e.target.value)} /></label></div>
        <div className="recipe-grid">{filteredRecipes.map((recipe, i) => <article className="recipe-card" key={recipe.id}>
          <button className={`recipe-art art-${i % 4} ${data.recipeImages?.[recipe.id]?.image_id ? "has-image" : ""}`} aria-label={`${recipe.title} bewerken`} onClick={() => setDialog({ kind: "recipe", recipe })}>{data.recipeImages?.[recipe.id]?.image_id ? <img className="recipe-generated-image" src={`/api/recipe-images/${data.recipeImages[recipe.id].image_id}`} alt={recipe.title} loading="lazy" /> : <><span>{foodIcons[recipe.meal]}</span><span className="art-scribble">gemaakt voor<br /><em>jouw tafel</em></span></>}<span className="recipe-category">{mealLabels[recipe.meal]}</span></button>
          <div className="recipe-body"><div className="recipe-meta"><Clock3 size={13} />{recipe.minutes} min<span>·</span><Users size={13} />{recipe.servings} porties</div><button className="recipe-title" onClick={() => setDialog({ kind: "recipe", recipe })}>{recipe.title}</button><div className="recipe-tags">{recipe.source?.type === "jumbo-list" && <span title={`Geïmporteerd uit Jumbo-lijstje: ${recipe.source.title}`}>Jumbo-lijstje</span>}{recipe.tags.slice(0, 2).map(t => <span key={t}>{t}</span>)}</div>
            <div className="recipe-actions"><button className="text-button inline" onClick={() => setDialog({ kind: "meal", date: week, slot: recipe.meal, meal: { id: "", date: week, slot: recipe.meal, recipeId: recipe.id, servings: data.settings.people } })}><Plus size={14} />Inplannen</button><button className="icon-button" aria-label={`${recipe.title} verwijderen`} disabled={busy} onClick={() => { if (confirm(`‘${recipe.title}’ verwijderen?`)) change({ type: "deleteRecipe", id: recipe.id }); }}><Trash2 size={14} /></button></div>
            <button type="button" className="text-button inline recipe-image-button" aria-label={`AI-afbeelding maken voor ${recipe.title}`} disabled={!data.aiConfigured || imagePending[recipe.id] || data.recipeImages?.[recipe.id]?.status === "running"} onClick={() => void makeRecipeImage(recipe.id, !!data.recipeImages?.[recipe.id]?.image_id)}>{imagePending[recipe.id] || data.recipeImages?.[recipe.id]?.status === "running" ? <><LoaderCircle size={14} className="spin" />Afbeelding maken…</> : <><Sparkles size={14} />{data.recipeImages?.[recipe.id]?.image_id ? "Nieuwe AI-afbeelding" : "Maak AI-afbeelding"}</>}</button>
            {data.recipeImages?.[recipe.id]?.error && <p className="error recipe-image-error" role="alert">{data.recipeImages[recipe.id].error}</p>}
          </div></article>)}<button className="new-recipe-card" onClick={() => setDialog({ kind: "recipe" })}><span><Plus size={25} /></span><strong>Een nieuwe favoriet?</strong><small>Voeg je eigen recept toe</small></button></div>
        <section className="panel assistant-tip"><Sparkles size={23} /><div><h3>Een receptidee, een beetje hulp.</h3><p>Vraag bijvoorbeeld: ‘Maak een snel recept voor linzensoep voor vier personen.’</p></div><button className="button small" onClick={() => { setChatOpen(true); setChatText("Maak een snel recept voor linzensoep voor vier personen."); }}>Vraag de assistent<ArrowRight size={15} /></button></section>
      </>}
      {tab === "shopping" && <div className="shopping-layout"><div>
        <section className="panel shopping-panel"><div className="section-heading"><div><h2>Ingrediënten voor deze week <span className="pill muted">{shopping.length}</span></h2><p>{completed ? `${completed} afgevinkt · ` : ""}Berekend op basis van maaltijden, voorraad en vaste weekboodschappen.</p></div><button className="button small" onClick={() => setDialog({ kind: "item", pantry: false })}><Plus size={15} />Product toevoegen</button></div>
          {shopping.length === 0 ? <div className="empty-state"><ShoppingBasket size={32} /><h3>Een frisse start voor je lijst.</h3><p>Plan een maaltijd of voeg vaste boodschappen toe.<br />Wij verzamelen hier de ingrediënten.</p><button className="button small" onClick={() => setTab("week")}>Plan iets lekkers<ArrowRight size={15} /></button></div> : <div className="shopping-items">{shopping.map(item => <div className={`shopping-item ${item.completed ? "completed" : ""}`} key={item.id}>
            <button className="check-button" aria-label={`${item.name} ${item.completed ? "weer op de lijst zetten" : "afvinken"}`} disabled={busy} onClick={() => change({ type: "checkItem", id: item.id, week, completed: !item.completed })}>{item.completed && <Check size={14} />}</button><div><strong>{item.name}</strong><small>{item.sources.join(" · ")}</small>{data.jumboProducts?.[ingredientKey(item)] && <small className="selected-jumbo-product"><ShoppingBasket size={12} />{data.jumboProducts[ingredientKey(item)].title}</small>}<button type="button" className="text-button item-product-button" aria-label={`Jumbo-product kiezen voor ${item.name}`} disabled={!jumbo?.connected || busy || jumboBusy} onClick={() => setProductItem(item)}>{data.jumboProducts?.[ingredientKey(item)] ? "Ander Jumbo-product kiezen" : "Jumbo-product kiezen"}</button></div><span className="quantity">{numberLabel(item.amount)} {unitLabels[item.unit]}</span>{item.manual && <button className="icon-button" aria-label={`${item.name} verwijderen`} disabled={busy} onClick={() => change({ type: "deleteItem", id: item.id })}><X size={14} /></button>}</div>)}</div>}
          <div className="list-footer"><span><Users size={14} />Gedeelde lijst · Bijgewerkt voor je hele huishouden</span><button className="text-button inline" disabled={busy} onClick={() => { change({ type: "prepare", week }); }}>Lijst bijwerken<ArrowDown size={14} /></button></div>
        </section>
        <section className="panel pantry-panel"><div className="section-heading"><div><h2>Al in huis</h2><p>Je voorraad wordt van de lijst afgetrokken.</p></div><button className="button small" onClick={() => setDialog({ kind: "item", pantry: true })}><Plus size={15} />Voorraad toevoegen</button></div>{!data.pantry.length && <p className="form-note">Voeg ingrediënten toe die je al hebt, zodat je ze niet dubbel koopt.</p>}{data.pantry.map(item => <div className="pantry-item" key={item.id}><Leaf size={15} /><strong>{item.name}</strong><span>{numberLabel(item.amount)} {unitLabels[item.unit]}</span><button className="icon-button" aria-label={`${item.name} uit de voorraad verwijderen`} disabled={busy} onClick={() => change({ type: "deletePantry", id: item.id })}><X size={14} /></button></div>)}</section>
      </div><div>
        <section className="panel jumbo-panel"><div className="jumbo-heading"><span className="jumbo-logo">JUMBO</span><span className={`pill ${jumbo?.connected ? "green" : "muted"}`}>{jumbo?.connected ? "Verbonden" : "Niet verbonden"}</span></div><h2>Jumbo-winkelmandje</h2><p>Vul je online mandje aan met de producten die nog openstaan.</p>
          <button className="button primary full" disabled={!jumbo?.connected || jumboBusy || shopping.length === completed} onClick={() => jumboOperation({ operation: "syncBasket", week, revision: data.revision })}>{jumboBusy && jumboOperationType === "syncBasket" ? <LoaderCircle size={16} className="spin" /> : <ShoppingBasket size={16} />}Naar Jumbo-mandje sturen</button><button className="button full" disabled={!jumbo?.connected || jumboBusy} onClick={() => jumboOperation({ operation: "basket" })}>{jumboBusy && jumboOperationType === "basket" ? <><LoaderCircle size={14} className="spin" />Winkelmandje ophalen…</> : <><ShoppingBasket size={14} />Huidig winkelmandje bekijken</>}</button><a className="text-button inline" href="https://www.jumbo.com" target="_blank" rel="noreferrer">Afrekenen bij Jumbo<ExternalLink size={13} /></a>
          <div className="connection-help"><CircleHelp size={16} /><span>{jumbo?.connected ? "Weektable vult aan tot het gewenste aantal. Afrekenen en bezorgen regel je bij Jumbo." : "Verbind de MCP via JUMBO_MCP_URL en JUMBO_MCP_TOKEN in je serveromgeving."}</span></div>
          {productProgress && <p className="form-note" role="status">{productProgress}</p>}
          <button className="button full" disabled={!jumbo?.connected || jumboBusy} onClick={() => jumboOperation({ operation: "list" })}>{jumboBusy && jumboOperationType === "list" ? <LoaderCircle size={14} className="spin" /> : <ShoppingBasket size={14} />}Jumbo-lijst bekijken</button>
          {jumboError && ["syncBasket", "list"].includes(jumboOperationType ?? "") && <p className="error form-note" role="alert">{jumboError}</p>}
          {jumboList && <div className="jumbo-confirmed-list"><h3>Teruggelezen bij Jumbo</h3><p>{jumboList.isActive ? "De actieve lijst volgens de Jumbo-API" : "Deze boodschappenlijst is niet actief"}</p>{jumboList.product_lookup_failed && <p>Niet alle productnamen konden worden opgehaald.</p>}<details className="jumbo-reported-list" open><summary>Alle {jumboList.items.length} door Jumbo gerapporteerde regels</summary>{jumboList.items.length ? <ul>{jumboList.items.map((item, index) => <li key={item.id ?? index} className={item.completed ? "is-completed" : ""}><Check size={13} aria-hidden="true" /><span>{item.product?.title || item.term || `Product ${item.sku ?? "zonder naam"}`}{item.product && item.term && item.term !== item.product.title && <small className="jumbo-product-note">{item.term}</small>}{jumboList.basket_derived_ids.includes(item.id ?? "") && <small className="jumbo-product-note">Deze regel-ID komt ook voor in het winkelmandje</small>}{item.completed && <small> · afgevinkt</small>}</span></li>)}</ul> : <p>Jumbo geeft een lege lijst terug.</p>}</details></div>}
        </section>
        <section className="panel delivery-panel"><span className="eyebrow">JE BEZORGVOORKEUR</span><h3>{dayLabels[data.settings.deliveryDay]} · {data.settings.deliveryWindow}</h3><span className="pill muted">Niet gereserveerd</span><p>Een voorkeur voor je planning. Kies en bevestig een beschikbaar tijdvak bij Jumbo.</p><button className="text-button inline" onClick={() => setTab("household")}>Voorkeur aanpassen<ArrowRight size={14} /></button></section>
      </div>
      {jumboOperationType === "basket" && <div ref={basketRef} className="basket-result"><JumboBasket basket={basket} busy={jumboBusy} error={jumboError} refresh={() => jumboOperation({ operation: "basket" })} /></div>}
      <section className="panel product-panel"><div className="section-heading"><div><h2>Zoek een Jumbo-product</h2><p>Zoek live via je verbonden MCP. Prijzen en voorraad kunnen veranderen.</p></div></div><form className="product-search" onSubmit={e => { e.preventDefault(); jumboOperation({ operation: "search", query: productQuery }); }}><input aria-label="Product zoeken" placeholder="Bijv. havermelk, pasta, spinazie…" value={productQuery} onChange={e => setProductQuery(e.target.value)} maxLength={120} required /><button className="button" disabled={!jumbo?.connected || jumboBusy}><Search size={16} />Zoeken</button></form>{jumboError && jumboOperationType === "search" && <p className="error" role="alert">{jumboError}</p>}{jumboResult !== null && <div className="jumbo-result"><h3>Antwoord van Jumbo</h3><pre>{JSON.stringify(jumboResult, null, 2)}</pre></div>}</section></div>}
      {tab === "household" && <>
        <SettingsForm settings={data.settings} revision={data.revision} busy={busy} save={save} />
        <NotificationSettings name={data.member.name} />
        <section className="panel members-panel">
          <div className="section-heading"><div><h2>Iedereen aan tafel</h2><p>Alle leden kunnen plannen aanpassen en toekomstige bestellingen goedkeuren.</p></div><Users size={21} /></div>
          <div className="members-list">{data.members.map(member => <div key={member.id}><span className="member-avatar">{member.name[0].toUpperCase()}</span><strong>{member.name}</strong><span className="pill muted">{member.id === data.member.id ? "Jij" : "Lid"}</span></div>)}</div>
          <HouseholdInvite />
        </section>
        <section className="panel usage-panel">
          <h2>Een beetje AI, bewust gebruikt.</h2>
          <p>{data.aiConfigured ? `Chat is ingesteld met ${data.aiModel}.` : "Chat is nog niet ingesteld. Voeg OPENAI_API_KEY toe om deze in te schakelen."} Handmatige functies gebruiken geen AI.</p>
          <div className="usage-bars"><label>Invoertokens deze maand <strong>{numberLabel(data.usage.input)} / {numberLabel(data.aiLimits.input)}</strong><progress value={data.usage.input} max={data.aiLimits.input} /></label><label>Uitvoertokens deze maand <strong>{numberLabel(data.usage.output)} / {numberLabel(data.aiLimits.output)}</strong><progress value={data.usage.output} max={data.aiLimits.output} /></label></div>
          <p className="form-note">Verbruik wordt per kalendermaand in UTC bijgehouden. Tokenlimieten worden op de server ingesteld; kosten hangen af van je aanbieder. Bij onzekere API-fouten blijft uit voorzorg een reservering staan.</p>
          <p className="form-note">Receptafbeeldingen deze maand: {data.imageUsage?.count ?? 0} / {data.imageUsage?.limit ?? 50}. Afbeeldingen worden opgeslagen en apart van chatgebruik geteld.</p>
        </section>
      </>}
      <footer className="page-footer"><span><Leaf size={13} />Een fijne week, maaltijd voor maaltijd.</span><span>Voor jouw dagelijkse leven.</span></footer>
    </main></div>
    {chatOpen && <aside className="chat-panel">
      <header><span className="assistant-mark"><Sparkles size={19} /></span><div><strong>Je keukenassistent</strong><small>Een beetje hulp, wanneer je wilt.</small></div><button className="icon-button" aria-label="Assistent sluiten" onClick={() => setChatOpen(false)}><X size={18} /></button></header>
      <div className="chat-messages" ref={chatMessages}><div className="assistant-welcome"><span className="little-icon"><Sprout size={27} /></span><h2>Lekker eten.<br /><em>Minder uitzoekwerk.</em></h2><p>Ik help je met recepten, je weekmenu<br />en de extra’s op je lijst.</p></div>
        {!data.messages.length && <><div className="chat-bubble assistant">Hoi {data.member.name.split(" ")[0]} 👋<br />Waarmee kan ik je week wat makkelijker maken?</div><div className="chat-suggestions">{["Bekijk mijn opgeslagen Jumbo-lijstjes", "Bedenk een snelle vegetarische maaltijd voor twee", "Wat kan ik koken met mijn voorraad?"].map(text => <button key={text} onClick={() => setChatText(text)}>{text}<ArrowRight size={13} /></button>)}</div></>}
        {data.messages.map(message => <div className={`chat-message ${message.role}`} key={message.id}><span className="message-author">{message.role === "assistant" ? "WEEKTABLE" : "JIJ"}</span><div className={`chat-bubble ${message.role}`}>{message.content}</div></div>)}{chatBusy && <div className="chat-bubble assistant thinking"><LoaderCircle size={15} className="spin" />Even meedenken…</div>}{chatError && <div className="chat-error" role="alert">{chatError}</div>}<div ref={chatEnd} />
      </div><div className="chat-composer">{!data.aiConfigured && <div className="chat-config-note"><span className="connection-dot" />Voeg een API-sleutel toe om te chatten.<button onClick={() => setTab("household")}>Meer info</button></div>}
        <form onSubmit={e => { e.preventDefault(); sendChat(); }}><textarea aria-label="Bericht aan je keukenassistent" placeholder="Wat eten we deze week?" value={chatText} maxLength={3000} rows={2} onChange={e => setChatText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } }} /><div><span>Recepten, maaltijden en extra boodschappen</span><button className="send-button" aria-label="Bericht versturen" disabled={chatBusy || !chatText.trim() || !data.aiConfigured}>{chatBusy ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}</button></div></form><p><Check size={12} />Deze assistent plaatst geen bestellingen.</p>
      </div></aside>}
    <nav className="mobile-nav">{nav.map(n => <button key={n.id} className={tab === n.id ? "active" : ""} onClick={() => { setTab(n.id); setChatOpen(false); }}><n.icon size={20} /><span>{n.id === "household" ? "Instellingen" : n.label}</span></button>)}<button className={chatOpen ? "active" : ""} onClick={() => setChatOpen(!chatOpen)}><MessageCircle size={20} /><span>Assistent</span></button></nav>
    {productItem && <JumboProductPicker key={ingredientKey(productItem)} item={productItem} selected={data.jumboProducts?.[ingredientKey(productItem)]} revision={productSend?.revision ?? data.revision} initialProducts={productSend?.pending[0]?.candidates} explanation={productSend?.pending[0]?.reason} allowClear={!productSend} select={chooseProduct} close={() => { productFlowToken.current++; setProductItem(null); if (productSend) { setProductSend(null); setNotice("Versturen geannuleerd. Er zijn geen producten verstuurd."); } }} />}
    {dialog && <Modal recipe={dialog.kind === "recipe"} title={dialog.kind === "recipe" ? dialog.recipe ? "Een recept om te bewaren." : "Voeg een nieuwe favoriet toe." : dialog.kind === "meal" ? "Tijd voor een lekkere maaltijd." : dialog.pantry ? "Al in de voorraadkast." : "Iets extra’s voor de lijst."} close={() => setDialog(null)}>
      {error && <p className="error" role="alert">{error}</p>}{dialog.kind === "recipe" && <RecipeForm recipe={dialog.recipe} save={save} busy={busy} />}{dialog.kind === "item" && <ItemForm pantry={dialog.pantry} save={save} busy={busy} />}
      {dialog.kind === "meal" && <form className="stack-form meal-form" onSubmit={async e => { e.preventDefault(); const f = new FormData(e.currentTarget); await save({ type: "meal", meal: { id: dialog.meal?.id || undefined, date: String(f.get("date")), slot: f.get("slot") as Meal["slot"], recipeId: String(f.get("recipe")), servings: Number(f.get("servings")), prepDate: String(f.get("prepDate") || "") || undefined } }); }}>
        <div className="form-grid"><label>Datum<input name="date" type="date" defaultValue={dialog.date} required /></label><label>Maaltijd<select name="slot" defaultValue={dialog.slot}>{slots.map(s => <option key={s} value={s}>{mealLabels[s]}</option>)}</select></label></div><label>Uit je receptenboek<select name="recipe" defaultValue={dialog.meal?.recipeId || ""} required><option value="" disabled>Kies iets lekkers</option>{data.recipes.map(r => <option value={r.id} key={r.id}>{r.title}</option>)}</select></label><label>Porties<input name="servings" type="number" defaultValue={dialog.meal?.servings || data.settings.people} min="1" max="50" required /></label>
        <label>Voorbereiden op <small>Optioneel, voor een maaltijd die je later opwarmt</small><input name="prepDate" type="date" defaultValue={dialog.meal?.prepDate} /></label>
        <div className="form-actions">{dialog.meal?.id && <button type="button" className="button danger" disabled={busy} onClick={() => save({ type: "deleteMeal", id: dialog.meal!.id })}><Trash2 size={15} />Maaltijd verwijderen</button>}<button className="button primary" disabled={busy || !data.recipes.length}>{busy ? "Opslaan…" : "Aan onze week toevoegen"}</button></div>
      </form>}
    </Modal>}
  </div>;
}
