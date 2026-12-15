import type { Recipe, Settings } from "./schema";
export const defaultSettings: Settings = {
  name: "Ons huishouden", people: 2, budget: 120, preferences: "", timezone: "Europe/Amsterdam",
  preparationDay: 4, preparationTime: "18:00", deliveryDay: 6, deliveryWindow: "Ochtend", automationEnabled: false, menuAutomationEnabled: false, essentials: [],
};
export const legacyStarterRecipes: Recipe[] = [
  { id: "overnight-oats", title: "Blueberry overnight oats", meal: "breakfast", servings: 2, minutes: 5, tags: ["Vegetarian", "Make ahead"], ingredients: [{ name: "Rolled oats", amount: 100, unit: "g" }, { name: "Milk", amount: 250, unit: "ml" }, { name: "Blueberries", amount: 100, unit: "g" }], instructions: "Mix oats and milk in two jars. Refrigerate overnight. Top with blueberries before serving." },
  { id: "chickpea-wraps", title: "Crunchy chickpea wraps", meal: "lunch", servings: 2, minutes: 15, tags: ["Vegetarian", "Quick"], ingredients: [{ name: "Chickpeas", amount: 240, unit: "g" }, { name: "Tortilla wraps", amount: 2, unit: "pcs" }, { name: "Cucumber", amount: 0.5, unit: "pcs" }, { name: "Greek yoghurt", amount: 80, unit: "g" }], instructions: "Drain and mash the chickpeas with yoghurt. Dice cucumber, season to taste, and divide everything between the wraps." },
  { id: "lemon-pasta", title: "Lemon & spinach pasta", meal: "dinner", servings: 2, minutes: 25, tags: ["Vegetarian", "Family favourite"], ingredients: [{ name: "Pasta", amount: 180, unit: "g" }, { name: "Spinach", amount: 200, unit: "g" }, { name: "Lemon", amount: 1, unit: "pcs" }, { name: "Crème fraîche", amount: 100, unit: "g" }], instructions: "Cook pasta, reserving a cup of the water. Wilt the spinach in a pan. Stir in crème fraîche, lemon zest and juice. Toss with pasta and loosen with cooking water. Season to taste." },
  { id: "traybake", title: "Roasted vegetable traybake", meal: "dinner", servings: 2, minutes: 40, tags: ["Vegan", "One tray"], ingredients: [{ name: "Potatoes", amount: 500, unit: "g" }, { name: "Carrots", amount: 300, unit: "g" }, { name: "Chickpeas", amount: 240, unit: "g" }, { name: "Olive oil", amount: 2, unit: "tbsp" }], instructions: "Heat oven to 200°C. Chop potatoes and carrots. Toss with drained chickpeas, oil and your preferred seasoning. Roast for 30–35 minutes until tender, turning halfway." },
];

const ingredientNames: Record<string, string> = {
  "Rolled oats": "Havermout", Milk: "Melk", Blueberries: "Blauwe bessen", Chickpeas: "Kikkererwten",
  "Tortilla wraps": "Tortillawraps", Cucumber: "Komkommer", "Greek yoghurt": "Griekse yoghurt",
  Spinach: "Spinazie", Lemon: "Citroen", Potatoes: "Aardappelen", Carrots: "Wortelen", "Olive oil": "Olijfolie",
};
const recipeText: Record<string, { title: string; tags: string[]; instructions: string }> = {
  "overnight-oats": { title: "Overnight oats met blauwe bessen", tags: ["Vegetarisch", "Vooraf maken"], instructions: "Meng havermout en melk in twee potjes. Zet een nacht in de koelkast. Voeg voor het serveren de blauwe bessen toe." },
  "chickpea-wraps": { title: "Knapperige wraps met kikkererwten", tags: ["Vegetarisch", "Snel"], instructions: "Giet de kikkererwten af en prak ze met de yoghurt. Snijd de komkommer in blokjes, breng op smaak en verdeel alles over de wraps." },
  "lemon-pasta": { title: "Pasta met citroen en spinazie", tags: ["Vegetarisch", "Gezinsfavoriet"], instructions: "Kook de pasta en bewaar een kopje kookwater. Laat de spinazie slinken in een pan. Roer de crème fraîche, citroenrasp en het citroensap erdoor. Meng met de pasta en voeg wat kookwater toe voor een smeuïge saus. Breng op smaak." },
  traybake: { title: "Geroosterde groenten uit de oven", tags: ["Veganistisch", "Eén bakplaat"], instructions: "Verwarm de oven voor op 200 °C. Snijd de aardappelen en wortelen. Meng met uitgelekte kikkererwten, olie en kruiden naar smaak. Rooster 30–35 minuten tot alles gaar is en schep halverwege om." },
};
export const starterRecipes: Recipe[] = legacyStarterRecipes.map(recipe => ({
  ...recipe, ...recipeText[recipe.id],
  ingredients: recipe.ingredients.map(item => ({ ...item, name: ingredientNames[item.name] || item.name })),
}));
