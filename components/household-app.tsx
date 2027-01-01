"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HouseholdInvite } from "./household-invite";
import { DayView, type CookingMeal } from "./day-view";
import { DateNavigator } from "./date-navigator";
import { CookingView } from "./cooking-view";
import { ArrowDown, ArrowRight, BookOpen, CalendarDays, Check, CheckCheck, CircleHelp, Clock3, Ellipsis, ExternalLink, Leaf, LoaderCircle, LogOut, MessageCircle, Plus, Search, Send, ShoppingBasket, Sparkles, Trash2, Users, X } from "lucide-react";
import type { State } from "@/lib/db";
import type { Action } from "@/lib/actions";
import type { Ingredient, Meal, Recipe } from "@/lib/schema";
import { ingredientKey, plusDays, weekShopping } from "@/lib/planning";
import { deliveryWeekStart, localDateTime, weekday } from "@/lib/delivery";
import type { MenuRun } from "@/lib/menu-schema";
import { MenuPlanningPanel } from "./menu-planning-panel";
import { NotificationSettings } from "./notification-settings";
import type { ProductMatch } from "@/lib/jumbo-matching";
import type { RecipeImage } from "@/lib/recipe-images";
import { EssentialsForm, ItemForm, Modal, RecipeForm, SettingsForm } from "./forms";
import { dayLabels, mealLabels, numberLabel, unitLabels } from "@/lib/locale";
import { euroLabel, jumboBasketSchema, type JumboBasketData } from "@/lib/jumbo-basket";
import { JumboBasket } from "./jumbo-basket";
import { jumboShoppingListSchema, type JumboShoppingList } from "@/lib/jumbo-sync";
import { JumboProductPicker } from "./jumbo-product-picker";
import { jumboProductResultsSchema, type JumboProduct } from "@/lib/jumbo-products";
import { JumboProductPhoto } from "./jumbo-product-photo";
import { RecipeJumboProducts } from "./recipe-jumbo-products";

type Tab = "today" | "week" | "recipes" | "shopping" | "household";
type AppState = State & { revision: number; member: { id: string; name: string }; members: { id: string; name: string }[]; messages: { id: number; role: string; content: string; canSuggestAlternative?: boolean; recipeId?: string | null }[]; aiConfigured: boolean; aiModel: string; usage: { input: number; output: number }; aiLimits: { input: number; output: number }; menuRuns?: MenuRun[]; recipeImages?: Record<string, RecipeImage>; imageUsage?: { count: number; limit: number }; jumboSuggestions?: Record<string, JumboProduct> };
type JumboStatus = { connected: boolean; configured: boolean; tools: string[] };
type JumboOperation = { operation: "basket" | "list" } | { operation: "search"; query: string } | { operation: "syncBasket"; week: string; revision: number };
type Dialog = { kind: "recipe"; recipe?: Recipe } | { kind: "recipeActions"; recipe: Recipe } | { kind: "recipeProducts"; recipe: Recipe } | { kind: "meal"; date: string; slot: Meal["slot"]; meal?: Meal } | { kind: "item"; pantry: boolean } | null;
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
  const [data, setData] = useState<AppState | null>(null), [tab, setTab] = useState<Tab>("today"), [selectedWeek, setWeek] = useState<string | null>(null);
  const week = selectedWeek ?? deliveryWeekStart(new Date(), data?.settings.deliveryDay ?? 1, data?.settings.timezone ?? "Europe/Amsterdam");
  const [dialog, setDialog] = useState<Dialog>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const [blockedRecipeId, setBlockedRecipeId] = useState<string | null>(null);
  const recipeDeleteAlert = useRef<HTMLDivElement>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [cooking, setCooking] = useState<{ meal: CookingMeal; step: number } | null>(null);
  const [chatOpen, setChatOpen] = useState(false), [chatText, setChatText] = useState(""), [chatBusy, setChatBusy] = useState(false), [chatError, setChatError] = useState("");
  const [chatRecipeId, setChatRecipeId] = useState<string | null>(null);
  const [recipeSearch, setRecipeSearch] = useState(""), [recipeFilter, setRecipeFilter] = useState("all");
  const [jumbo, setJumbo] = useState<JumboStatus | null>(null), [jumboError, setJumboError] = useState(""), [jumboBusy, setJumboBusy] = useState(false), [jumboResult, setJumboResult] = useState<JumboProduct[] | null>(null), [productQuery, setProductQuery] = useState("");
  const [basket, setBasket] = useState<JumboBasketData | null>(null), [jumboOperationType, setJumboOperationType] = useState<JumboOperation["operation"] | null>(null);
  const [jumboList, setJumboList] = useState<JumboShoppingList | null>(null);
  const [productItem, setProductItem] = useState<(Ingredient & { match?: ProductMatch }) | null>(null);
  const catalogueConnected = jumbo?.connected === true && jumbo.tools.includes("jumbo_search_catalog");
  const loadWeekSuggestions = tab === "shopping" && catalogueConnected && !!data;
  const [menuBusy, setMenuBusy] = useState(false), [menuError, setMenuError] = useState("");
  const [menuRequestWeek, setMenuRequestWeek] = useState<string | null>(null);
  const [productSend, setProductSend] = useState<{ token: number; week: string; revision: number; pending: ProductMatch[] } | null>(null);
  const productFlowToken = useRef(0);
  const [productProgress, setProductProgress] = useState("");
  const chatMessages = useRef<HTMLDivElement>(null);
  const [imagePending, setImagePending] = useState<Record<string, boolean>>({});
  const basketRef = useRef<HTMLDivElement>(null);
  const dialogRevision = useRef<number | undefined>(undefined);
  const refresh = useCallback(async () => { const next = await request("/api/state"); setData(next); return next as AppState; }, []);
  useEffect(() => {
    const mealId = new URLSearchParams(location.search).get("meal");
    refresh().then(next => {
      const meal = mealId ? next.meals.find(item => item.id === mealId) : undefined;
      if (meal) setDialog({ kind: "meal", date: meal.date, slot: meal.slot, meal });
    }).catch(e => setError(e.message));
  }, [refresh]);
  useEffect(() => { dialogRevision.current = dialog ? data?.revision : undefined; }, [dialog]);
  useEffect(() => {
    const params = new URLSearchParams(location.search), targetWeek = params.get("week");
    setWeek(targetWeek && /^\d{4}-\d{2}-\d{2}$/.test(targetWeek) && !Number.isNaN(Date.parse(targetWeek)) ? targetWeek : null); setMenuError("");
  }, [data?.settings.deliveryDay, data?.settings.timezone]);
  useEffect(() => { const target = new URLSearchParams(location.search).get("tab"); if (target === "order") setTab("week");
    else if (target === "week" || target === "shopping" || target === "household" || target === "recipes") setTab(target); }, []);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === "visible" && tab !== "household" && !dialog && !productItem && !busy && !chatBusy && !menuBusy && !jumboBusy && !productSend) refresh().catch(() => {}); }, 30000);
    return () => clearInterval(timer);
  }, [refresh, dialog, productItem, busy, chatBusy, menuBusy, jumboBusy, productSend, tab]);
  useEffect(() => { setMenuError(""); }, [week]);
  useEffect(() => { request("/api/jumbo").then(setJumbo).catch(e => setJumboError(e.message)); }, []);
  useEffect(() => {
    if (!loadWeekSuggestions) return;
    let active = true;
    request("/api/jumbo", { operation: "weekSuggestions", week }).then(result => {
      if (active) setData(current => current && ({ ...current, jumboSuggestions: result.suggestions }));
    }).catch(() => {});
    return () => { active = false; };
  }, [loadWeekSuggestions, week]);
  useEffect(() => {
    if (!Object.values(data?.recipeImages ?? {}).some(image => image.status === "running")) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh().catch(() => {}); }, 2000);
    return () => clearInterval(timer);
  }, [data?.recipeImages, refresh]);
  useEffect(() => {
    if (!chatOpen) return;
    const frame = requestAnimationFrame(() => { const messages = chatMessages.current; if (messages) messages.scrollTop = messages.scrollHeight; });
    return () => cancelAnimationFrame(frame);
  }, [chatOpen, chatRecipeId, data?.messages.length, chatBusy]);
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
  async function sendChat(text = chatText, alternativeTo?: number) {
    if (!text.trim() || !data || chatBusy) return;
    setChatBusy(true); setChatError("");
    if (alternativeTo === undefined) setChatText("");
    try { await request("/api/chat", { text, week, revision: data.revision, alternativeTo, recipeId: chatRecipeId ?? undefined }); await refresh(); }
    catch (e) { setChatError(e instanceof Error ? e.message : "Chatten is niet gelukt."); if (alternativeTo === undefined) setChatText(text); await refresh().catch(() => {}); }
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
      else setJumboResult(jumboProductResultsSchema.parse(result).products);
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
    } else setNotice(sku ? "Jumbo-product gekozen. Je keuze wordt gebruikt bij het versturen." : "Bewaarde productkeuze gewist.");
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

  function navigate(next: Tab) {
    setTab(next);
    setError("");
    setBlockedRecipeId(null);
    setChatOpen(false);
    setCooking(null);
    window.scrollTo(0, 0);
  }
  function openAssistant(prompt?: string, recipeId?: string) {
    if (prompt || chatRecipeId) setChatText(prompt ?? "");
    setChatError("");
    setChatRecipeId(recipeId ?? null);
    setChatOpen(true);
  }

  if (!data) return <main className="loading-screen"><span className="brand"><Leaf />weektable.</span>{error ? <><p className="error">{error}</p><button className="button" onClick={() => refresh().catch(e => setError(e.message))}>Opnieuw proberen</button></> : <LoaderCircle className="spin" />}</main>;
  const chatRecipe = data.recipes.find(recipe => recipe.id === chatRecipeId);
  const chatHistory = chatRecipeId ? data.messages.filter(message => message.recipeId === chatRecipeId) : data.messages;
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
  const shopping = weekShopping(data, week);
  const pickerMatch = productSend?.pending[0] ?? productItem?.match;
  const pickerKey = productItem ? ingredientKey(productItem) : "";
  const savedProduct = data.jumboProducts?.[pickerKey];
  const pickerProduct = savedProduct ?? data.jumboSuggestions?.[pickerKey] ?? pickerMatch?.selected ?? undefined;
  const completed = shopping.filter(i => i.completed).length;
  const scheduledRecipeMeals = blockedRecipeId
    ? data.meals.filter(meal => meal.recipeId === blockedRecipeId).toSorted((a, b) => a.date.localeCompare(b.date) || slots.indexOf(a.slot) - slots.indexOf(b.slot))
    : [];
  const filteredRecipes = data.recipes.filter(r => (recipeFilter === "all" || r.meal === recipeFilter) && `${r.title} ${r.tags.join(" ")}`.toLowerCase().includes(recipeSearch.toLowerCase()));
  const currentWeek = week === deliveryWeekStart(new Date(), data.settings.deliveryDay, data.settings.timezone);
  const inOrder = tab === "week" || tab === "shopping";
  const nav = [
    { id: "today" as const, label: "Vandaag", icon: CalendarDays },
    { id: "week" as const, label: "Bestelling", icon: ShoppingBasket },
    { id: "recipes" as const, label: "Recepten", icon: BookOpen },
  ];
  const titles = { today: selectedDay && selectedDay !== today ? dayLabels[weekday(selectedDay)] : "Vandaag", week: "Bestelling", shopping: "Bestelling", recipes: "Recepten", household: "Instellingen" };
  const navActive = (id: typeof nav[number]["id"]) => id === "week" ? inOrder : id === tab;
  const navigation = nav.map(item => <button key={item.id} className={navActive(item.id) ? "active" : ""} aria-current={navActive(item.id) ? "page" : undefined} onClick={() => {
    if (item.id === "today") setSelectedDay(null);
    navigate(item.id);
  }}><item.icon size={20} /><span>{item.label}</span></button>);
  return <div className="app-shell">
    <aside className="sidebar">
      <a href="/" className="brand"><span className="brand-icon"><Leaf size={21} /></span>weektable<span className="brand-dot">.</span></a>
      <nav aria-label="Hoofdnavigatie">{navigation}</nav>
    </aside>
    <div className="main-shell"><header className="topbar app-topbar">
      <a href="/" className="topbar-brand" aria-label="Weektable start"><Leaf size={18} />Weektable</a>
      <div>
        <button className="button small" onClick={() => openAssistant()} aria-label="Assistent"><MessageCircle size={18} /><span>Assistent</span></button>
        <button className="icon-button profile-button" aria-label="Instellingen" title="Instellingen" onClick={() => navigate("household")}>{data.member.name[0].toUpperCase()}</button>
      </div>
    </header>
    <main className="main-content"><div className="page-heading app-page-heading"><h1>{titles[tab]}</h1>{tab === "recipes" && <button className="button primary" onClick={() => setDialog({ kind: "recipe" })}><Plus size={17} />Nieuw recept</button>}</div>
      {error && <div className="alert error" role="alert">{error}<button className="icon-button" aria-label="Melding sluiten" onClick={() => setError("")}><X size={16} /></button></div>}
      {tab === "recipes" && scheduledRecipeMeals.length > 0 && <div className="alert error recipe-delete-alert" ref={recipeDeleteAlert} tabIndex={-1}>
        <div>
          <p role="alert">Verwijder dit recept eerst uit de maaltijdplanning.</p>
          <div className="recipe-planning-links">
            {scheduledRecipeMeals.map(meal => <a key={meal.id} className="button" href={`?tab=recipes&meal=${encodeURIComponent(meal.id)}`} onClick={event => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              setDialog({ kind: "meal", date: meal.date, slot: meal.slot, meal });
            }}>
              Naar {mealLabels[meal.slot].toLowerCase()} op {dateLabel(meal.date, { weekday: "long", day: "numeric", month: "short" })}<ArrowRight size={16} aria-hidden="true" />
            </a>)}
          </div>
        </div>
        <button className="icon-button" aria-label="Melding sluiten" onClick={() => setBlockedRecipeId(null)}><X size={16} /></button>
      </div>}
      {notice && <div className="toast" role="status"><CheckCheck size={18} />{notice}</div>}
      {tab === "today" && <DayView date={selectedDay ?? today} today={today} meals={data.meals} recipes={data.recipes} images={data.recipeImages}
        onDate={setSelectedDay} onAdd={() => setDialog({ kind: "meal", date: selectedDay ?? today, slot: "dinner" })}
        onEdit={meal => setDialog({ kind: "meal", date: meal.date, slot: meal.slot, meal })}
        onCook={meal => setCooking({ meal, step: 0 })}
        onPlan={() => { const date = selectedDay ?? today; setWeek(plusDays(date, -((weekday(date) - data.settings.deliveryDay + 7) % 7))); navigate("week"); }} />}
      {inOrder && <div className="order-week-toolbar">
        <DateNavigator unit="week" disabled={jumboBusy || !!productSend} onPrevious={() => setWeek(plusDays(week, -7))} onNext={() => setWeek(plusDays(week, 7))}>
          <span className="date-navigator-value"><time dateTime={week}>{dateLabel(week, { day: "numeric", month: "short" })}</time> – <time dateTime={days[6]}>{dateLabel(days[6], { day: "numeric", month: "short" })}</time></span>
        </DateNavigator>
        <div className="order-week-status">
          {currentWeek ? <span className="pill muted">Deze bezorgweek</span> : <button className="text-button inline" disabled={jumboBusy || !!productSend} onClick={() => setWeek(null)}>Deze bezorgweek</button>}
        </div>
      </div>}
      {inOrder && <div role="group" aria-label="Bestelling voorbereiden" className="order-switch">
        <button className={tab === "week" ? "selected" : ""} aria-pressed={tab === "week"} onClick={() => navigate("week")}>Weekmenu</button>
        <button className={tab === "shopping" ? "selected" : ""} aria-pressed={tab === "shopping"} onClick={() => navigate("shopping")}>Boodschappenlijst <span className="order-count">{shopping.length - completed}</span></button>
      </div>}
      {tab === "week" && <>
        <MenuPlanningPanel data={data} week={week} run={data.menuRuns?.find(run => run.week === week)} busy={busy || chatBusy || (menuBusy && menuRequestWeek !== week)} generating={menuBusy && menuRequestWeek === week} error={menuRequestWeek === week ? menuError : ""} generate={() => void generateMenu()} accept={id => change({ type: "acceptMenuProposal", id })} dismiss={id => change({ type: "dismissMenuProposal", id })} />
        {data.aiConfigured && <button className="text-button inline order-assistant" onClick={() => openAssistant(`Help me het weekmenu van ${week} aan te passen. `)}><Sparkles size={16} />Pas dit weekmenu aan</button>}
        <section className="planner-section"><details className="planner-details"><summary>Weekrooster</summary><div className="section-heading"><button className="button small" onClick={() => setDialog({ kind: "meal", date: week, slot: "dinner" })}><Plus size={15} />Maaltijd toevoegen</button></div><div className="planner-scroll"><div className="planner-grid"><div className="planner-corner" />{days.map(date => <div className={`day-heading ${date === today ? "today" : ""}`} key={date}><span>{dateLabel(date, { weekday: "short" })}</span><strong>{dateLabel(date, { day: "numeric" })}</strong></div>)}{prepByDate.size > 0 && <div className="planner-row">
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
        </div>}{slots.map(slot => <div className="planner-row" key={slot}><div className="slot-label"><span>{slotIcons[slot]}</span>{mealLabels[slot]}</div>{days.map(date => { const meal = weekMeals.find(m => m.date === date && m.slot === slot); const recipe = data.recipes.find(r => r.id === meal?.recipeId); const imageId = recipe && data.recipeImages?.[recipe.id]?.image_id; return <button key={date} className={`meal-cell ${recipe ? `filled ${slot}` : ""}`} onClick={() => setDialog({ kind: "meal", date, slot, meal })} aria-label={`${date} ${mealLabels[slot]}${recipe ? `: ${recipe.title}` : ": maaltijd toevoegen"}`}>{recipe ? <>{imageId ? <img className="meal-photo" src={`/api/recipe-images/${encodeURIComponent(imageId)}`} alt="" loading="lazy" decoding="async" /> : <span className="meal-emoji">{foodIcons[slot]}</span>}<strong>{recipe.title}</strong><small>{meal?.servings} porties · {recipe.minutes} min</small>{meal?.prepDate && <small>Opwarmen · maak {dateLabel(meal.prepDate, { weekday: "long" })}</small>}</> : <Plus size={16} />}</button>; })}</div>)}</div></div></details></section>
        <button className="button primary order-next" onClick={() => navigate("shopping")}>Naar boodschappen<ArrowRight size={17} /></button>
      </>}
      {tab === "recipes" && <>
        <div className="collection-toolbar"><div className="filter-tabs">{["all" as const, ...slots].map(slot => <button key={slot} className={recipeFilter === slot ? "selected" : ""} onClick={() => setRecipeFilter(slot)}>{slot === "all" ? "Alle recepten" : mealLabels[slot]}</button>)}</div><label className="search-field"><Search size={16} /><input aria-label="Recepten zoeken" placeholder="Zoek recepten…" value={recipeSearch} onChange={e => setRecipeSearch(e.target.value)} /></label></div>
        <div className="recipe-grid">{filteredRecipes.map((recipe, i) => <article className="recipe-card" key={recipe.id}>
          <button className={`recipe-art art-${i % 4} ${data.recipeImages?.[recipe.id]?.image_id ? "has-image" : ""}`} aria-label={`${recipe.title} bewerken`} onClick={() => setDialog({ kind: "recipe", recipe })}>{data.recipeImages?.[recipe.id]?.image_id ? <img className="recipe-generated-image" src={`/api/recipe-images/${data.recipeImages[recipe.id].image_id}`} alt={recipe.title} loading="lazy" /> : <><span>{foodIcons[recipe.meal]}</span><span className="art-scribble">gemaakt voor<br /><em>jouw tafel</em></span></>}<span className="recipe-category">{mealLabels[recipe.meal]}</span></button>
          <div className="recipe-body"><div className="recipe-meta"><Clock3 size={13} />{recipe.minutes} min<span>·</span><Users size={13} />{recipe.servings} porties</div><button className="recipe-title" onClick={() => setDialog({ kind: "recipe", recipe })}>{recipe.title}</button><div className="recipe-tags">{recipe.source?.type === "jumbo-list" && <span title={`Geïmporteerd uit Jumbo-lijstje: ${recipe.source.title}`}>Jumbo-lijstje</span>}{recipe.tags.slice(0, 2).map(t => <span key={t}>{t}</span>)}</div>
            {data.recipeImages?.[recipe.id]?.error && <p className="error recipe-image-error" role="alert">{data.recipeImages[recipe.id].error}</p>}
            <div className="recipe-actions">
              <button type="button" className="button recipe-plan-button" onClick={() => setDialog({ kind: "meal", date: week, slot: recipe.meal, meal: { id: "", date: week, slot: recipe.meal, recipeId: recipe.id, servings: data.settings.people } })}>Inplannen</button>
              <button type="button" className="button recipe-more-button" title="Meer opties" aria-label={`Meer opties voor ${recipe.title}`} aria-haspopup="dialog" aria-busy={!!imagePending[recipe.id] || data.recipeImages?.[recipe.id]?.status === "running"} onClick={() => setDialog({ kind: "recipeActions", recipe })}>
                {imagePending[recipe.id] || data.recipeImages?.[recipe.id]?.status === "running" ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <Ellipsis size={20} aria-hidden="true" />}
              </button>
            </div>
          </div></article>)}<button className="new-recipe-card" onClick={() => setDialog({ kind: "recipe" })}><span><Plus size={25} /></span><strong>Een nieuwe favoriet?</strong><small>Voeg je eigen recept toe</small></button></div>
      </>}
      {tab === "shopping" && <div className="shopping-layout"><div>
        <EssentialsForm items={data.settings.essentials} rotations={data.weeklyRotations ?? []} revision={data.revision} save={save} busy={busy} />
        <section className="panel shopping-panel">
          <div className="section-heading">
            <div><h2>Ingrediënten voor deze week</h2>{completed > 0 && <p>{completed} afgevinkt</p>}</div>
            <button className="button small" onClick={() => setDialog({ kind: "item", pantry: false })}><Plus size={15} />Product toevoegen</button>
          </div>
          <div className="shopping-send" id="jumbo-mandje">
            <button className="button primary full" disabled={!jumbo?.connected || jumboBusy || shopping.length === completed} onClick={() => jumboOperation({ operation: "syncBasket", week, revision: data.revision })}>{jumboBusy && jumboOperationType === "syncBasket" ? <LoaderCircle size={16} className="spin" /> : <ShoppingBasket size={16} />}Naar Jumbo-mandje sturen</button>
            {productProgress && <p className="form-note" role="status">{productProgress}</p>}
            {jumboError && jumboOperationType === "syncBasket" && <p className="error form-note" role="alert">{jumboError}</p>}
          </div>
          {shopping.length === 0 ? <div className="empty-state"><ShoppingBasket size={32} /><h3>Je boodschappenlijst is leeg.</h3><p>Plan een maaltijd of voeg een product toe.</p><button className="button small" onClick={() => navigate("week")}>Plan maaltijden<ArrowRight size={15} /></button></div> : <div className="shopping-items">{shopping.map(item => {
            const key = ingredientKey(item);
            const product = data.jumboProducts?.[key] ?? data.jumboSuggestions?.[key];
            return <div className={`shopping-item ${item.completed ? "completed" : ""}`} key={item.id}>
              <button className="check-button" aria-label={`${item.name} ${item.completed ? "weer op de lijst zetten" : "afvinken"}`} disabled={busy} onClick={() => change({ type: "checkItem", id: item.id, week, completed: !item.completed })}>{item.completed && <Check size={14} />}</button>
              <div>
                <strong>{item.name}</strong><small>{item.sources.join(" · ")}</small>
                {product && <div className="selected-jumbo-product"><JumboProductPhoto image={product.image} /><span>{product.title}</span></div>}
                <button type="button" className="text-button item-product-button" aria-label={`Jumbo-product kiezen voor ${item.name}`} disabled={!jumbo?.connected || busy || jumboBusy} onClick={() => setProductItem(item)}>{product ? "Ander Jumbo-product kiezen" : "Jumbo-product kiezen"}</button>
              </div>
              <span className="quantity">{numberLabel(item.amount)} {unitLabels[item.unit]}</span>
              {item.manual && <button className="icon-button" aria-label={`${item.name} verwijderen`} disabled={busy} onClick={() => change({ type: "deleteItem", id: item.id })}><X size={14} /></button>}
            </div>;
          })}</div>}
          <div className="list-footer"><span><Users size={14} />Gedeelde lijst · Bijgewerkt voor je hele huishouden</span><button className="text-button inline" disabled={busy} onClick={() => { change({ type: "prepare", week }); }}>Lijst bijwerken<ArrowDown size={14} /></button></div>
        </section>
        <section className="panel pantry-panel"><div className="section-heading"><div><h2>Al in huis</h2><p>Je voorraad wordt van de lijst afgetrokken.</p></div><button className="button small" onClick={() => setDialog({ kind: "item", pantry: true })}><Plus size={15} />Voorraad toevoegen</button></div>{!data.pantry.length && <p className="form-note">Voeg ingrediënten toe die je al hebt, zodat je ze niet dubbel koopt.</p>}{data.pantry.map(item => <div className="pantry-item" key={item.id}><Leaf size={15} /><strong>{item.name}</strong><span>{numberLabel(item.amount)} {unitLabels[item.unit]}</span><button className="icon-button" aria-label={`${item.name} uit de voorraad verwijderen`} disabled={busy} onClick={() => change({ type: "deletePantry", id: item.id })}><X size={14} /></button></div>)}</section>
      </div><div>
        <section className="panel jumbo-panel"><div className="jumbo-heading"><span className="jumbo-logo">JUMBO</span><span className={`pill ${jumbo?.connected ? "green" : "muted"}`}>{jumbo?.connected ? "Verbonden" : "Niet verbonden"}</span></div><h2>Jumbo-winkelmandje</h2><p>Vul je online mandje aan met de producten die nog openstaan.</p>
          <button className="button full" disabled={!jumbo?.connected || jumboBusy} onClick={() => jumboOperation({ operation: "basket" })}>{jumboBusy && jumboOperationType === "basket" ? <><LoaderCircle size={14} className="spin" />Winkelmandje ophalen…</> : <><ShoppingBasket size={14} />Huidig winkelmandje bekijken</>}</button><a className="text-button inline" href="https://www.jumbo.com" target="_blank" rel="noreferrer">Afrekenen bij Jumbo<ExternalLink size={13} /></a>
          <div className="connection-help"><CircleHelp size={16} /><span>{jumbo?.connected ? "Weektable vult aan tot het gewenste aantal. Afrekenen en bezorgen regel je bij Jumbo." : "Verbind de MCP via JUMBO_MCP_URL en JUMBO_MCP_TOKEN in je serveromgeving."}</span></div>
          <button className="button full" disabled={!jumbo?.connected || jumboBusy} onClick={() => jumboOperation({ operation: "list" })}>{jumboBusy && jumboOperationType === "list" ? <LoaderCircle size={14} className="spin" /> : <ShoppingBasket size={14} />}Jumbo-lijst bekijken</button>
          {jumboError && jumboOperationType === "list" && <p className="error form-note" role="alert">{jumboError}</p>}
          {jumboList && <div className="jumbo-confirmed-list"><h3>Teruggelezen bij Jumbo</h3><p>{jumboList.isActive ? "De actieve lijst volgens de Jumbo-API" : "Deze boodschappenlijst is niet actief"}</p>{jumboList.product_lookup_failed && <p>Niet alle productnamen konden worden opgehaald.</p>}<details className="jumbo-reported-list" open><summary>Alle {jumboList.items.length} door Jumbo gerapporteerde regels</summary>{jumboList.items.length ? <ul>{jumboList.items.map((item, index) => <li key={item.id ?? index} className={item.completed ? "is-completed" : ""}><Check size={13} aria-hidden="true" />{item.product && <JumboProductPhoto image={item.product.image} />}<span className="jumbo-list-copy">{item.product?.title || item.term || `Product ${item.sku ?? "zonder naam"}`}{item.product && item.term && item.term !== item.product.title && <small className="jumbo-product-note">{item.term}</small>}{jumboList.basket_derived_ids.includes(item.id ?? "") && <small className="jumbo-product-note">Deze regel-ID komt ook voor in het winkelmandje</small>}{item.completed && <small> · afgevinkt</small>}</span></li>)}</ul> : <p>Jumbo geeft een lege lijst terug.</p>}</details></div>}
        </section>
        <section className="panel delivery-panel"><span className="eyebrow">JE BEZORGVOORKEUR</span><h3>{dayLabels[data.settings.deliveryDay]} · {data.settings.deliveryWindow}</h3><span className="pill muted">Niet gereserveerd</span><p>Een voorkeur voor je planning. Kies en bevestig een beschikbaar tijdvak bij Jumbo.</p><button className="text-button inline" onClick={() => setTab("household")}>Voorkeur aanpassen<ArrowRight size={14} /></button></section>
      </div>
      {jumboOperationType === "basket" && <div ref={basketRef} className="basket-result"><JumboBasket basket={basket} busy={jumboBusy} error={jumboError} refresh={() => jumboOperation({ operation: "basket" })} /></div>}
      <section className="panel product-panel">
        <div className="section-heading"><h2>Zoek een Jumbo-product</h2></div>
        <form className="product-search" onSubmit={e => { e.preventDefault(); jumboOperation({ operation: "search", query: productQuery }); }}>
          <input aria-label="Product zoeken" placeholder="Bijv. havermelk, pasta, spinazie…" value={productQuery} onChange={e => setProductQuery(e.target.value)} maxLength={120} required />
          <button className="button" disabled={!jumbo?.connected || jumboBusy}><Search size={16} />Zoeken</button>
        </form>
        {jumboError && jumboOperationType === "search" && <p className="error" role="alert">{jumboError}</p>}
        {jumboResult && <div className="jumbo-result product-picker-results">
          {!jumboResult.length && <p className="form-note">Geen producten gevonden.</p>}
          {jumboResult.map(product => <div className="product-option" key={product.sku}>
            <JumboProductPhoto image={product.image} />
            <span className="product-option-copy"><strong>{product.title}</strong>{product.pack_size && <small>{product.pack_size}</small>}{!product.is_available && <small>Niet beschikbaar</small>}</span>
            <strong className="product-option-price">{euroLabel(product.promo_price ?? product.price)}</strong>
          </div>)}
        </div>}
      </section></div>}
      {tab === "household" && <>
        <SettingsForm settings={data.settings} revision={data.revision} busy={busy} save={save} />
        <NotificationSettings name={data.member.name} />
        <section className="panel members-panel">
          <div className="section-heading"><div><h2>Iedereen aan tafel</h2><p>Leden van je Weektable-huishouden.</p></div><Users size={21} /></div>
          <div className="members-list">{data.members.map(member => <div key={member.id}><span className="member-avatar">{member.name[0].toUpperCase()}</span><strong>{member.name}</strong><span className="pill muted">{member.id === data.member.id ? "Jij" : "Lid"}</span></div>)}</div>
          <HouseholdInvite />
        </section>
        <section className="panel usage-panel">
          <h2>AI-gebruik</h2>
          <p>{data.aiConfigured ? `Chat is ingesteld met ${data.aiModel}.` : "Chat is nog niet ingesteld. Voeg OPENAI_API_KEY toe om deze in te schakelen."} Handmatige functies gebruiken geen AI.</p>
          <div className="usage-bars"><label>Invoertokens deze maand <strong>{numberLabel(data.usage.input)} / {numberLabel(data.aiLimits.input)}</strong><progress value={data.usage.input} max={data.aiLimits.input} /></label><label>Uitvoertokens deze maand <strong>{numberLabel(data.usage.output)} / {numberLabel(data.aiLimits.output)}</strong><progress value={data.usage.output} max={data.aiLimits.output} /></label></div>
          <p className="form-note">Verbruik wordt per kalendermaand in UTC bijgehouden. Tokenlimieten worden op de server ingesteld; kosten hangen af van je aanbieder. Bij onzekere API-fouten blijft uit voorzorg een reservering staan.</p>
          <p className="form-note">Receptafbeeldingen deze maand: {data.imageUsage?.count ?? 0} / {data.imageUsage?.limit ?? 50}. Afbeeldingen worden opgeslagen en apart van chatgebruik geteld.</p>
        </section>
      </>}
      {tab === "household" && <button className="button" onClick={async () => { try { await request("/api/auth", { mode: "logout" }); location.reload(); } catch (failure) { setError((failure as Error).message); } }}><LogOut size={17} />Uitloggen</button>}
    </main></div>
    {chatOpen && <Modal title="Je keukenassistent" close={() => setChatOpen(false)} variant="assistant"><div className="chat-panel">
      {chatRecipe && <p className="chat-recipe-context"><BookOpen size={16} aria-hidden="true" /><span>Je bewerkt <strong>{chatRecipe.title}</strong></span></p>}
      <div className="chat-messages" ref={chatMessages}>
        {!chatRecipeId && !chatHistory.length && <><div className="chat-suggestions">{["Bekijk mijn opgeslagen Jumbo-lijstjes", "Bedenk een snelle vegetarische maaltijd voor twee", "Wat kan ik koken met mijn voorraad?"].map(text => <button key={text} onClick={() => setChatText(text)}>{text}<ArrowRight size={13} /></button>)}</div></>}
        {chatHistory.map(message => <div className={`chat-message ${message.role}`} key={message.id}><span className="message-author">{message.role === "assistant" ? "WEEKTABLE" : "JIJ"}</span><div className={`chat-bubble ${message.role}`}>{message.content}</div>
          {message.canSuggestAlternative && <button type="button" className="button chat-recipe-alternative" disabled={chatBusy || !data.aiConfigured} onClick={() => void sendChat("Bedenk iets anders", message.id)}>Bedenk iets anders</button>}
        </div>)}{chatBusy && <div className="chat-bubble assistant thinking"><LoaderCircle size={15} className="spin" />Even meedenken…</div>}{chatError && <div className="chat-error" role="alert">{chatError}</div>}
      </div><div className="chat-composer">{!data.aiConfigured && <div className="chat-config-note"><span className="connection-dot" />Voeg een API-sleutel toe om te chatten.<button onClick={() => navigate("household")}>Instellingen</button></div>}
        <form onSubmit={e => { e.preventDefault(); sendChat(); }}><textarea aria-label="Bericht aan je keukenassistent" placeholder="Wat eten we deze week?" value={chatText} maxLength={3000} rows={2} onChange={e => setChatText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); } }} /><div><button className="send-button" aria-label="Bericht versturen" disabled={chatBusy || !chatText.trim() || !data.aiConfigured}>{chatBusy ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}</button></div></form>
      </div></div></Modal>}
    {!chatOpen && cooking && <CookingView meal={cooking.meal} step={cooking.step} onStep={step => setCooking(current => current && ({ ...current, step }))}
      close={() => setCooking(null)} aiConfigured={data.aiConfigured} ask={() => openAssistant(`Ik maak ‘${cooking.meal.recipe.title}’ voor ${cooking.meal.servings} porties${cooking.step ? ` en ben bij stap ${cooking.step}` : ""}. `)} />}
    <nav className="mobile-nav" aria-label="Hoofdnavigatie">{navigation}</nav>
    {dialog?.kind === "recipeActions" && <Modal title="Receptopties" close={() => setDialog(null)}>
      <p className="recipe-options-title">{dialog.recipe.title}</p>
      <div className="recipe-options">
        {catalogueConnected && <button type="button" className="button" onClick={() => setDialog({ kind: "recipeProducts", recipe: dialog.recipe })}><ShoppingBasket size={16} aria-hidden="true" />Jumbo-producten</button>}
        <button type="button" className="button" disabled={!data.aiConfigured || imagePending[dialog.recipe.id] || data.recipeImages?.[dialog.recipe.id]?.status === "running"} onClick={() => {
          setDialog(null);
          void makeRecipeImage(dialog.recipe.id, !!data.recipeImages?.[dialog.recipe.id]?.image_id);
        }}>
          {imagePending[dialog.recipe.id] || data.recipeImages?.[dialog.recipe.id]?.status === "running" ? <><LoaderCircle size={16} className="spin" aria-hidden="true" />Afbeelding maken…</> : <><Sparkles size={16} aria-hidden="true" />{data.recipeImages?.[dialog.recipe.id]?.image_id ? "Nieuwe AI-afbeelding" : "Maak AI-afbeelding"}</>}
        </button>
        <button type="button" className="button danger" disabled={busy} onClick={() => {
          const recipe = dialog.recipe;
          if (data.meals.some(meal => meal.recipeId === recipe.id)) {
            setDialog(null);
            setError("");
            setBlockedRecipeId(recipe.id);
            requestAnimationFrame(() => recipeDeleteAlert.current?.focus());
          } else if (confirm(`‘${recipe.title}’ verwijderen?`)) {
            setDialog(null);
            setBlockedRecipeId(null);
            change({ type: "deleteRecipe", id: recipe.id });
          }
        }}><Trash2 size={16} aria-hidden="true" />Recept verwijderen</button>
      </div>
    </Modal>}
    {dialog?.kind === "recipeProducts" && <RecipeJumboProducts key={dialog.recipe.id} recipeId={dialog.recipe.id} title={dialog.recipe.title} saved={data.jumboProducts} choose={match => setProductItem({ ...match.ingredient, match })} close={() => setDialog(null)} />}
    {productItem && <JumboProductPicker key={pickerKey} item={productItem} selected={pickerProduct} preferredSku={savedProduct?.sku} revision={productSend?.revision ?? data.revision}
      initialProducts={!pickerMatch?.selected && pickerMatch?.candidates.length ? pickerMatch.candidates : undefined} explanation={pickerMatch?.reason} allowClear={!!savedProduct && !productSend} select={chooseProduct}
      close={() => { productFlowToken.current++; setProductItem(null); if (productSend) { setProductSend(null); setNotice("Versturen geannuleerd. Er zijn geen producten verstuurd."); } }} />}
    {dialog && dialog.kind !== "recipeActions" && dialog.kind !== "recipeProducts" && <Modal recipe={dialog.kind === "recipe"} title={dialog.kind === "recipe" ? dialog.recipe ? "Recept bewerken" : "Nieuw recept" : dialog.kind === "meal" ? "Maaltijd plannen" : dialog.pantry ? "Voorraad toevoegen" : "Product toevoegen"} close={() => setDialog(null)}>
      {error && <p className="error" role="alert">{error}</p>}{dialog.kind === "recipe" && <>
        {dialog.recipe && data.aiConfigured && <button type="button" className="text-button inline recipe-assistant" onClick={() => { openAssistant(`Ik wil het bestaande recept ‘${dialog.recipe!.title}’ aanpassen. `, dialog.recipe!.id); setDialog(null); }}><Sparkles size={16} />Bewerk met AI</button>}
        <RecipeForm recipe={dialog.recipe} save={save} busy={busy} />
      </>}{dialog.kind === "item" && <ItemForm pantry={dialog.pantry} save={save} busy={busy} />}
      {dialog.kind === "meal" && <form className="stack-form meal-form" onSubmit={async e => { e.preventDefault(); const f = new FormData(e.currentTarget); await save({ type: "meal", meal: { id: dialog.meal?.id || undefined, date: String(f.get("date")), slot: f.get("slot") as Meal["slot"], recipeId: String(f.get("recipe")), servings: Number(f.get("servings")), prepDate: String(f.get("prepDate") || "") || undefined } }); }}>
        <div className="form-grid"><label>Datum<input name="date" type="date" defaultValue={dialog.date} required /></label><label>Maaltijd<select name="slot" defaultValue={dialog.slot}>{slots.map(s => <option key={s} value={s}>{mealLabels[s]}</option>)}</select></label></div><label>Uit je receptenboek<select name="recipe" defaultValue={dialog.meal?.recipeId || ""} required><option value="" disabled>Kies iets lekkers</option>{data.recipes.map(r => <option value={r.id} key={r.id}>{r.title}</option>)}</select></label><label>Porties<input name="servings" type="number" defaultValue={dialog.meal?.servings || data.settings.people} min="1" max="50" required /></label>
        <label>Voorbereiden op <small>Optioneel, voor een maaltijd die je later opwarmt</small><input name="prepDate" type="date" defaultValue={dialog.meal?.prepDate} /></label>
        <div className="form-actions">{dialog.meal?.id && <button type="button" className="button danger" disabled={busy} onClick={() => save({ type: "deleteMeal", id: dialog.meal!.id })}><Trash2 size={15} />Maaltijd verwijderen</button>}<button className="button primary" disabled={busy || !data.recipes.length}>{busy ? "Opslaan…" : "Aan onze week toevoegen"}</button></div>
      </form>}
    </Modal>}
  </div>;
}
