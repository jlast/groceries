"use client";

import { CalendarDays, ChevronLeft, ChevronRight, CookingPot, Plus } from "lucide-react";
import { weekday } from "@/lib/delivery";
import { dayLabels, mealLabels } from "@/lib/locale";
import { plusDays } from "@/lib/planning";
import type { Meal, Recipe } from "@/lib/schema";

export type CookingMeal = { recipe: Recipe; servings: number; reheat: boolean; prepDate?: string };

const slotOrder: Meal["slot"][] = ["breakfast", "lunch", "dinner", "snack"];
const weekdayLabel = (date: string) => dayLabels[weekday(date)].toLowerCase();
const fullDate = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
const portions = (count: number) => `${count} ${count === 1 ? "portie" : "porties"}`;

export function DayView({ date, today, meals, recipes, images, onDate, onAdd, onEdit, onCook, onPlan }: {
  date: string; today: string; meals: Meal[]; recipes: Recipe[];
  images?: Record<string, { image_id?: string | null }>;
  onDate: (date: string | null) => void; onAdd: () => void; onEdit: (meal: Meal) => void;
  onCook: (meal: CookingMeal) => void; onPlan: () => void;
}) {
  const recipeById = new Map(recipes.map(recipe => [recipe.id, recipe]));
  const served = meals.filter(meal => meal.date === date).sort((a, b) => slotOrder.indexOf(a.slot) - slotOrder.indexOf(b.slot));
  const prepare = meals.filter(meal => meal.prepDate === date && meal.date > date);
  const ahead = new Map<string, Meal[]>();
  for (const meal of prepare) {
    const existing = ahead.get(meal.recipeId) ?? [];
    existing.push(meal);
    ahead.set(meal.recipeId, existing);
  }

  return <section className="day-view" aria-label="Dagmaaltijden">
    <div className="day-toolbar">
      <button type="button" className="icon-button" aria-label="Vorige dag" onClick={() => onDate(plusDays(date, -1))}><ChevronLeft size={20} /></button>
      <div><time dateTime={date}>{fullDate(date)}</time>{date !== today && <button className="text-button" onClick={() => onDate(null)}>Terug naar vandaag</button>}</div>
      <button type="button" className="icon-button" aria-label="Volgende dag" onClick={() => onDate(plusDays(date, 1))}><ChevronRight size={20} /></button>
    </div>

    <section className="day-section" aria-labelledby="day-menu-title">
      <div className="day-section-heading"><h2 id="day-menu-title">Op het menu</h2><button className="button" onClick={onAdd}><Plus size={17} />Maaltijd toevoegen</button></div>
      {!served.length && <div className="panel day-empty"><p>Er staan geen maaltijden op deze dag.</p><button className="text-button" onClick={onPlan}>Bekijk het weekmenu</button></div>}
      <div className="day-cards">{served.map(meal => {
        const recipe = recipeById.get(meal.recipeId);
        if (!recipe) return null;
        const batch = !meal.prepDate && served.find(item => !item.prepDate && item.recipeId === recipe.id)?.id === meal.id ? ahead.get(recipe.id) ?? [] : [];
        const cookingServings = meal.servings + batch.reduce((total, item) => total + item.servings, 0);
        const image = images?.[recipe.id]?.image_id;
        return <article className="panel day-card" key={meal.id}>
          {image && <img className="day-card-photo" src={`/api/recipe-images/${encodeURIComponent(image)}`} alt="" loading="lazy" decoding="async" />}
          <div className="day-card-content">
            <p className="day-card-label">{mealLabels[meal.slot]}</p>
            <h3>{recipe.title}</h3>
            {meal.prepDate ? <p>{portions(meal.servings)} om op te warmen · gemaakt op {weekdayLabel(meal.prepDate)}</p>
              : batch.length ? <p>Kook {portions(cookingServings)}. Eet er {meal.servings} op deze dag en bewaar de rest voor {[...new Set(batch.map(item => item.date))].sort().map(weekdayLabel).join(" en ")}.</p>
              : <p>{portions(meal.servings)} · {recipe.minutes} min</p>}
            <div className="day-card-actions">
              <button className="button primary" onClick={() => onCook({ recipe, servings: cookingServings, reheat: !!meal.prepDate, prepDate: meal.prepDate })}><CookingPot size={17} />{meal.prepDate ? "Opwarmen" : "Start kookstand"}</button>
              <button className="text-button" onClick={() => onEdit(meal)}>Maaltijd wijzigen</button>
            </div>
          </div>
        </article>;
      })}</div>
    </section>

    {[...ahead.keys()].some(id => !served.some(meal => !meal.prepDate && meal.recipeId === id)) && <section className="day-section" aria-labelledby="day-prep-title">
      <div className="day-section-heading"><h2 id="day-prep-title">Vooruit koken</h2></div>
      <div className="day-cards">{[...ahead].map(([recipeId, batch]) => {
        const recipe = recipeById.get(recipeId);
        if (!recipe || served.some(meal => !meal.prepDate && meal.recipeId === recipeId)) return null;
        const servings = batch.reduce((total, meal) => total + meal.servings, 0);
        const image = images?.[recipeId]?.image_id;
        return <article className="panel day-card" key={recipeId}>
          {image && <img className="day-card-photo" src={`/api/recipe-images/${encodeURIComponent(image)}`} alt="" loading="lazy" decoding="async" />}
          <div className="day-card-content"><p className="day-card-label"><CalendarDays size={16} /> Voor {[...new Set(batch.map(meal => meal.date))].sort().map(weekdayLabel).join(" en ")}</p>
            <h3>{recipe.title}</h3><p>{portions(servings)} · {recipe.minutes} min</p>
            <div className="day-card-actions"><button className="button primary" onClick={() => onCook({ recipe, servings, reheat: false })}><CookingPot size={17} />Start kookstand</button></div>
          </div>
        </article>;
      })}</div>
    </section>}
  </section>;
}
