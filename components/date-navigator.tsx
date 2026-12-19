import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function DateNavigator({ unit, onPrevious, onNext, disabled, children }: {
  unit: "dag" | "week";
  onPrevious: () => void;
  onNext: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return <div className="date-navigator">
    <button type="button" className="icon-button" aria-label={`Vorige ${unit}`} disabled={disabled} onClick={onPrevious}><ChevronLeft size={20} aria-hidden="true" /></button>
    <div className="date-navigator-label">{children}</div>
    <button type="button" className="icon-button" aria-label={`Volgende ${unit}`} disabled={disabled} onClick={onNext}><ChevronRight size={20} aria-hidden="true" /></button>
  </div>;
}
