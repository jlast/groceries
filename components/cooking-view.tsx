"use client";

import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { numberLabel, unitLabels } from "@/lib/locale";
import { cookingSteps } from "@/lib/recipe-steps";
import type { Ingredient } from "@/lib/schema";
import { Modal } from "./forms";
import type { CookingMeal } from "./day-view";

function IngredientAmounts({ items, multiplier }: { items: (Ingredient & { recipeTotal?: boolean })[]; multiplier: number }) {
  return <ul className="cooking-ingredients">{items.map((item, index) => <li key={index}>
    <span>{item.name}</span>
    <div><strong>{numberLabel(item.amount * multiplier)} {unitLabels[item.unit]}</strong>{item.recipeTotal && <small>Recepttotaal</small>}</div>
  </li>)}</ul>;
}

export function CookingView({ meal, step, onStep, close, ask, aiConfigured }: {
  meal: CookingMeal; step: number; onStep: (step: number) => void;
  close: () => void; ask: () => void; aiConfigured: boolean;
}) {
  const { recipe, servings, reheat } = meal;
  const steps = cookingSteps(recipe.instructions, recipe.ingredients);
  const currentStep = steps[step - 1];
  const multiplier = servings / recipe.servings;
  const finalStep = step >= steps.length;
  const stepHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step > 0) stepHeading.current?.focus();
  }, [step]);
  return <Modal title={recipe.title} close={close} variant="cooking">
    <div className="cooking-body">
      <p className="cooking-context">{servings} {servings === 1 ? "portie" : "porties"}{reheat ? " · Opwarmen" : ""}</p>
      {reheat ? <section className="cooking-step"><h3>Opwarmen</h3><p>Warm de voorbereide porties op om te serveren.</p></section>
        : step === 0 ? <section><h3>Ingrediënten</h3><IngredientAmounts items={recipe.ingredients} multiplier={multiplier} /></section>
        : currentStep && <>
          <section className="cooking-step" aria-live="polite">
            <h3 ref={stepHeading} tabIndex={-1}>Stap {step} van {steps.length}</h3>
            <p>{currentStep.text}</p>
            {currentStep.ingredients.length > 0 && <div className="cooking-step-ingredients">
              <h4>Ingrediënten bij deze stap</h4>
              <IngredientAmounts items={currentStep.ingredients} multiplier={multiplier} />
            </div>}
          </section>
          <details className="cooking-all-ingredients" key={step}>
            <summary>Alle ingrediënten</summary>
            <IngredientAmounts items={recipe.ingredients} multiplier={multiplier} />
          </details>
        </>}
      {aiConfigured && <button type="button" className="text-button cooking-ask" onClick={ask}><Sparkles size={16} />Vraag over dit gerecht</button>}
    </div>
    <div className="cooking-actions">
      {!reheat && step > 0 && <button type="button" className="button" onClick={() => onStep(step - 1)}><ChevronLeft size={18} />Vorige</button>}
      <button type="button" className="button primary" onClick={() => reheat || finalStep ? close() : onStep(step + 1)}>
        {reheat || finalStep ? "Klaar" : step === 0 ? "Begin met koken" : "Volgende stap"}{!reheat && !finalStep && <ChevronRight size={18} />}
      </button>
    </div>
  </Modal>;
}
