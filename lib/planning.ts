import type { Ingredient, Meal, PantryItem, Recipe, Settings, ShoppingItem, WeeklyRotation } from "./schema";
import type { State } from "./db";
import { ingredientNameKey } from "./ingredient-names";

const conversion: Record<Ingredient["unit"], [Ingredient["unit"], number]> = {
  g: ["g", 1], kg: ["g", 1000], ml: ["ml", 1], l: ["ml", 1000], pcs: ["pcs", 1], tsp: ["tsp", 1], tbsp: ["tbsp", 1],
};
export function ingredientKey(item: Ingredient) {
  return `${ingredientNameKey(item.name)}|${conversion[item.unit][0]}`;
}
export function amountInBase(item: Ingredient) { return item.amount * conversion[item.unit][1]; }
export function shoppingForWeek(meals: Meal[], recipes: Recipe[], essentials: Settings["essentials"], pantry: PantryItem[],
  rotation?: { week: string; groups: WeeklyRotation[] },
): ShoppingItem[] {
  const items = new Map<string, ShoppingItem>();
  const add = (ingredient: Ingredient, multiplier: number, source: string) => {
    const key = ingredientKey(ingredient);
    const current = items.get(key) ?? { id: key, name: ingredient.name, amount: 0, unit: conversion[ingredient.unit][0], sources: [], completed: false, manual: false };
    current.amount += amountInBase(ingredient) * multiplier;
    if (!current.sources.includes(source)) current.sources.push(source);
    items.set(key, current);
  };
  for (const meal of meals) {
    const recipe = recipes.find(r => r.id === meal.recipeId);
    if (!recipe) continue;
    for (const item of recipe.ingredients) {
      if (!item.inStock) add(item, meal.servings / recipe.servings, recipe.title);
    }
  }
  for (const item of essentials) add(item, 1, "Vaste weekboodschap");
  if (rotation) {
    const weekIndex = Math.floor(Date.parse(rotation.week) / (7 * 86400000));
    for (const group of rotation.groups) {
      const total = group.items.length;
      const start = ((weekIndex * group.count % total) + total) % total;
      for (let offset = 0; offset < group.count; offset++) add(group.items[(start + offset) % total], 1, `Wisselgroep · ${group.name}`);
    }
  }
  for (const item of pantry) {
    const current = items.get(ingredientKey(item));
    if (current) current.amount = Math.max(0, current.amount - amountInBase(item));
  }
  return [...items.values()].filter(i => i.amount > 0).map(i => {
    const amount = Math.round(i.amount * 100) / 100;
    return { ...i, id: `${i.id}:${amount}`, amount };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
export function weekShopping(state: Pick<State, "meals" | "recipes" | "settings" | "pantry" | "manualItems" | "checked" | "weeklyRotations">, week: string) {
  const end = plusDays(week, 7);
  const meals = state.meals.filter(meal => meal.date >= week && meal.date < end);
  const generated = shoppingForWeek(meals, state.recipes, state.settings.essentials, state.pantry, { week, groups: state.weeklyRotations ?? [] });
  return [...generated, ...state.manualItems].map(item => ({ ...item, completed: !!state.checked[`${week}|${item.id}`] }));
}
export function monday(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}
export function plusDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
