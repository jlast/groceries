"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { capitalizeIngredient, numberRecipeSteps, type Ingredient, type Recipe, type RecipeIngredient, type Settings, type WeeklyRotation, weeklyRotationSchema } from "@/lib/schema";
import type { Action } from "@/lib/actions";
import { dayLabels, mealLabels, unitLabels } from "@/lib/locale";

export const units = ["g", "kg", "ml", "l", "pcs", "tsp", "tbsp"] as const;
export function IngredientRows({ value, onChange, recipe = false, addLabel = "Ingrediënt toevoegen" }: { value: RecipeIngredient[]; onChange: (value: RecipeIngredient[]) => void; recipe?: boolean; addLabel?: string }) {
  const updateIngredient = (index: number, patch: Partial<RecipeIngredient>) => onChange(value.map((item, i) => i === index ? { ...item, ...patch } : item));
  return <div className="ingredient-rows">
    {value.map((item, index) => <div className={recipe ? "ingredient-row recipe-ingredient-row" : "ingredient-row"} key={index} role={recipe ? "group" : undefined} aria-label={recipe ? item.name || `Nieuw ingrediënt ${index + 1}` : undefined}>
      <input aria-label={`Ingrediënt ${index + 1}`} placeholder="Ingrediënt" value={item.name} required maxLength={120} onChange={event => updateIngredient(index, { name: event.target.value })} />
      <input aria-label={`Hoeveelheid ${index + 1}`} type="number" step="any" min="0.01" max="100000" required value={item.amount || ""} onChange={event => updateIngredient(index, { amount: Number(event.target.value) })} />
      <select aria-label={`Eenheid ${index + 1}`} value={item.unit} onChange={event => updateIngredient(index, { unit: event.target.value as Ingredient["unit"] })}>{units.map(unit => <option key={unit} value={unit}>{unitLabels[unit]}</option>)}</select>
      <button type="button" className="icon-button" aria-label={`Ingrediënt ${index + 1} verwijderen`} onClick={() => onChange(value.filter((_, i) => i !== index))}><Trash2 size={16} /></button>
      {recipe && <label className="checkbox-label ingredient-stock"><input type="checkbox" checked={!!item.inStock} aria-label={`Standaard in huis: ${item.name || `ingrediënt ${index + 1}`}`} onChange={event => updateIngredient(index, { inStock: event.target.checked })} />Standaard in huis</label>}
    </div>)}
    <button type="button" className="text-button inline" onClick={() => onChange([...value, { name: "", amount: 1, unit: "pcs" }])}><Plus size={15} />{addLabel}</button>
  </div>;
}
export function Modal({ title, children, close, recipe = false, variant }: { title: string; children: React.ReactNode; close: () => void; recipe?: boolean; variant?: "cooking" | "assistant" }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.scrollTop = 0;
    return () => dialog.close();
  }, []);
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget) close(); }}><dialog ref={ref} className={`modal${recipe ? " recipe-modal" : ""}${variant ? ` ${variant}-modal` : ""}`} aria-label={title} onCancel={e => { e.preventDefault(); close(); }}><header><h2>{title}</h2><button className="icon-button" aria-label={variant === "assistant" ? "Assistent sluiten" : "Venster sluiten"} autoFocus={recipe || !!variant} onClick={close}><X size={20} /></button></header>{children}</dialog></div>;
}
export function RecipeForm({ recipe, save, busy }: { recipe?: Recipe; save: (action: Action) => Promise<unknown>; busy: boolean }) {
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(recipe?.ingredients.map(item => ({ ...item, name: capitalizeIngredient(item.name) })) || [{ name: "", amount: 1, unit: "pcs" }]);
  const instructions = useRef<HTMLTextAreaElement>(null);
  const stepHelpId = useId();
  const linkableIngredients = [...new Set(ingredients.map(item => item.name.trim()).filter(name => name && !/[{}:]/.test(name)))];
  function insertIngredient(name: string) {
    const field = instructions.current;
    if (!field) return;
    const link = `{${name}}`;
    if (field.value.length - (field.selectionEnd - field.selectionStart) + link.length > field.maxLength) return;
    field.setRangeText(link, field.selectionStart, field.selectionEnd, "end");
    field.focus();
  }

  return <form className="stack-form" onSubmit={async e => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    await save({ type: "recipe", recipe: { id: recipe?.id, title: String(f.get("title")), meal: f.get("meal") as Recipe["meal"], servings: Number(f.get("servings")), minutes: Number(f.get("minutes")), ingredients, instructions: String(f.get("instructions")), tags: String(f.get("tags")).split(",").map(t => t.trim()).filter(Boolean) } });
  }}><label>Naam van het recept<input name="title" defaultValue={recipe?.title} placeholder="Iets lekkers…" maxLength={120} required /></label><div className="form-grid three"><label>Maaltijd<select name="meal" defaultValue={recipe?.meal || "dinner"}>{Object.entries(mealLabels).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label><label>Porties<input name="servings" type="number" min="1" max="50" defaultValue={recipe?.servings || 2} required /></label><label>Minuten<input name="minutes" type="number" min="1" max="1440" defaultValue={recipe?.minutes || 25} required /></label></div><div><label>Ingrediënten <small>Hoeveelheden voor het aantal porties hierboven</small></label><IngredientRows value={ingredients} onChange={setIngredients} recipe /></div><div className="recipe-step-editor">
      <label>Bereiding<textarea ref={instructions} name="instructions" rows={5} defaultValue={recipe && numberRecipeSteps(recipe.instructions)} placeholder="Wat doe je bij elke stap?" aria-describedby={stepHelpId} required maxLength={12000} /></label>
      <p className="form-note" id={stepHelpId}>Gebruik <code>{"{Ui}"}</code> voor het hele ingrediënt of <code>{"{Olijfolie: 1 el}"}</code> voor een deel.</p>
      {linkableIngredients.length > 0 && <details>
        <summary>Ingrediënt invoegen</summary>
        <div className="recipe-step-links">{linkableIngredients.map(name => <button key={name} type="button" className="button small" onClick={() => insertIngredient(name)}>{name}</button>)}</div>
      </details>}
    </div><label>Labels <small>Gescheiden door komma’s</small><input name="tags" defaultValue={recipe?.tags.join(", ")} placeholder="Snel, vegetarisch, gezinsfavoriet" /></label><button className="button primary" disabled={busy || !ingredients.length}>{busy ? "Opslaan…" : "Recept opslaan"}</button></form>;
}
export function ItemForm({ save, pantry, busy }: { save: (action: Action) => Promise<unknown>; pantry: boolean; busy: boolean }) {
  return <form className="stack-form" onSubmit={async e => { e.preventDefault(); const f = new FormData(e.currentTarget); await save({ type: pantry ? "pantry" : "manualItem", item: { name: String(f.get("name")), amount: Number(f.get("amount")), unit: f.get("unit") as Ingredient["unit"] } }); }}><label>Product<input name="name" placeholder="Bijv. melk" required autoFocus maxLength={120} /></label><div className="form-grid"><label>Hoeveelheid<input name="amount" type="number" min="0.01" step="any" max="100000" defaultValue="1" required /></label><label>Eenheid<select aria-label="Eenheid" name="unit" defaultValue="pcs">{units.map(u => <option key={u} value={u}>{unitLabels[u]}</option>)}</select></label></div>{pantry && <p className="form-note">Gebruik dezelfde ingrediëntnamen als in je recepten. Je voorraad wordt van de benodigdheden voor elke week afgetrokken; werk de hoeveelheden bij wanneer je iets gebruikt.</p>}<button className="button primary" disabled={busy}>{busy ? "Opslaan…" : pantry ? "Aan voorraad toevoegen" : "Aan boodschappenlijst toevoegen"}</button></form>;
}
const commonTimeZones = [
  ["Europe/Amsterdam", "Amsterdam"],
  ["Europe/Brussels", "Brussel"],
  ["Europe/London", "Londen"],
  ["UTC", "UTC"],
];
const otherTimeZones = (Intl.supportedValuesOf?.("timeZone") ?? []).filter(zone => !commonTimeZones.some(([value]) => value === zone));

export function EssentialsForm({ items, rotations, revision, save, busy }: { items: Ingredient[]; rotations: WeeklyRotation[]; revision: number; save: (action: Action, revision?: number) => Promise<number | undefined>; busy: boolean }) {
  const [draft, setDraft] = useState<{ items: Ingredient[]; rotations: WeeklyRotation[]; revision: number } | null>(null);
  const [validation, setValidation] = useState("");
  const draftItems = draft?.items ?? items;
  const draftRotations = draft?.rotations ?? rotations;

  function update(patch: { items?: Ingredient[]; rotations?: WeeklyRotation[] }) {
    setValidation("");
    setDraft({ items: draftItems, rotations: draftRotations, revision: draft?.revision ?? revision, ...patch });
  }

  return <details className="panel essentials-panel">
    <summary>Altijd op de lijst</summary>
    <form className="stack-form essentials-form" onSubmit={async event => {
      event.preventDefault();
      if (!draft) return;
      for (const group of draft.rotations) {
        const result = weeklyRotationSchema.safeParse(group);
        if (!result.success) {
          setValidation(group.items.length ? result.error.issues[0].message : "Voeg minstens één product toe aan elke wisselgroep.");
          return;
        }
      }
      if (await save({ type: "essentials", items: draft.items, rotations: draft.rotations }, draft.revision) !== undefined) setDraft(null);
    }}>
      <p className="form-note">Deze producten komen elke week op je boodschappenlijst. Je voorraad wordt ervan afgetrokken.</p>
      <IngredientRows value={draftItems} onChange={next => update({ items: next })} />
      <section className="weekly-rotations" aria-labelledby="weekly-rotations-title">
        <h3 id="weekly-rotations-title">Wisselgroepen</h3>
        <p className="form-note">Weektable kiest elke bezorgweek het ingestelde aantal uit elke groep.</p>
        {draftRotations.map((group, index) => {
          const label = `Wisselgroep ${index + 1}`;
          const updateGroup = (patch: Partial<WeeklyRotation>) => update({ rotations: draftRotations.map(item => item.id === group.id ? { ...item, ...patch } : item) });
          return <fieldset className="weekly-rotation" key={group.id}>
            <legend>{group.name.trim() || label}</legend>
            <div className="form-grid weekly-rotation-fields">
              <label>Naam<input value={group.name} onChange={event => updateGroup({ name: event.target.value })} placeholder="Bijv. Fruit" maxLength={50} required /></label>
              <label>Aantal per week<input type="number" value={group.count || ""} onChange={event => updateGroup({ count: Number(event.target.value) })} min={1} max={Math.max(1, group.items.length)} required /></label>
            </div>
            <IngredientRows value={group.items} onChange={next => updateGroup({ items: next })} addLabel="Productoptie toevoegen" />
            <button type="button" className="text-button inline weekly-rotation-remove" aria-label={`${group.name.trim() || label} verwijderen`} onClick={() => update({ rotations: draftRotations.filter(item => item.id !== group.id) })}><Trash2 size={15} />Groep verwijderen</button>
          </fieldset>;
        })}
        <button type="button" className="button" disabled={draftRotations.length >= 10} onClick={() => update({ rotations: [...draftRotations, { id: crypto.randomUUID(), name: "", count: 1, items: [] }] })}><Plus size={15} />Wisselgroep toevoegen</button>
      </section>
      {validation && <p className="error" role="alert">{validation}</p>}
      <button type="submit" className="button primary" disabled={!draft || busy}>Vaste boodschappen opslaan</button>
    </form>
  </details>;
}

export function SettingsForm({ settings, revision, save, busy }: { settings: Settings; revision: number; save: (action: Action, revision?: number) => Promise<number | undefined>; busy: boolean }) {
  const [baseRevision, setBaseRevision] = useState(revision);
  const days = dayLabels;
  return <form className="settings-form" onSubmit={async e => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    const savedRevision = await save({ type: "settings", settings: { name: String(f.get("name")), people: Number(f.get("people")), budget: Number(f.get("budget")), preferences: String(f.get("preferences")), timezone: String(f.get("timezone")), preparationDay: Number(f.get("preparationDay")), preparationTime: String(f.get("preparationTime")), deliveryDay: Number(f.get("deliveryDay")), deliveryWindow: String(f.get("deliveryWindow")), automationEnabled: f.get("automationEnabled") === "on", menuAutomationEnabled: f.get("menuAutomationEnabled") === "on" } }, baseRevision);
    if (savedRevision !== undefined) setBaseRevision(savedRevision);
  }}>
    <section className="panel settings-section"><div className="section-heading"><div><h2>Je huishouden</h2></div></div>
      <div className="form-grid"><label>Naam van het huishouden<input name="name" defaultValue={settings.name} maxLength={80} required /></label><label>Standaardaantal porties<input name="people" type="number" defaultValue={settings.people} min="1" max="30" required /></label><label>Weekbudget (€)<input name="budget" type="number" min="0" max="10000" step="0.01" defaultValue={settings.budget} required /></label><label>Tijdzone<select name="timezone" defaultValue={settings.timezone} required>
        {!commonTimeZones.some(([zone]) => zone === settings.timezone) && !otherTimeZones.includes(settings.timezone) && <option value={settings.timezone}>{settings.timezone}</option>}
        {commonTimeZones.map(([zone, label]) => <option key={zone} value={zone}>{label}</option>)}
        {otherTimeZones.length > 0 && <optgroup label="Meer tijdzones">{otherTimeZones.map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}</optgroup>}
      </select></label></div>
      <label>Eetvoorkeuren en dieetwensen<textarea name="preferences" rows={8} defaultValue={settings.preferences} placeholder="Bijv. vegetarisch, geen pinda’s of op dinsdag alleen iets opwarmen…" maxLength={3000} /></label><p className="form-note">De weekmenuplanner gebruikt deze voorkeuren per dag, ook als je vooruit wilt koken. Het budget is een richtbedrag, geen gevalideerde prijsschatting.</p>
    </section>
    <section className="panel settings-section"><div className="section-heading"><div><h2>Je weekritme</h2></div></div>
      <div className="form-grid week-rhythm-grid"><label>Voorbereidingsdag<select name="preparationDay" defaultValue={settings.preparationDay}>{days.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label><label>Tijdstip<input name="preparationTime" type="time" required defaultValue={settings.preparationTime} /></label><label>Gewenste bezorgdag<select name="deliveryDay" defaultValue={settings.deliveryDay}>{days.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label><label>Gewenst tijdvak<input name="deliveryWindow" defaultValue={settings.deliveryWindow} placeholder="Zaterdag, 09:00–12:00" maxLength={100} /></label></div>
      <label className="checkbox-label"><input type="checkbox" name="menuAutomationEnabled" defaultChecked={settings.menuAutomationEnabled ?? false} />Avondmenu automatisch invullen</label>
      <p className="form-note">Vult lege avonden vanaf de komende bezorgdag met je eigen passende recepten. Bestaande maaltijden blijven staan. Bij te weinig recepten krijg je voorstellen die je zelf kunt bewaren en inplannen. Bijvoorbeeld: woensdag plannen voor donderdag t/m woensdag.</p>
      <label className="checkbox-label"><input type="checkbox" name="automationEnabled" defaultChecked={settings.automationEnabled} />De lokale boodschappenlijst automatisch voorbereiden</label>
      <p className="form-note">Je bezorgweek loopt zeven dagen vanaf de gewenste bezorgdag. Het planmoment gebruikt je tijdzone. Op de bezorgdag zelf bereiden we de volgende bezorgweek voor. De server haalt een gemist planmoment in zolang de bezorgdatum nog in de toekomst ligt.</p>
    </section>
    <button className="button primary" disabled={busy}>{busy ? "Opslaan…" : "Instellingen opslaan"}</button>
  </form>;
}
