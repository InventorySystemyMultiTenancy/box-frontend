import { Truck } from "lucide-react";

// Projeto de guincho: fundo laranja nos cards/linhas e a etiqueta "Guincho".
export const TOW_CARD_CLASS = "border-orange-400 bg-orange-50 dark:border-orange-500/70 dark:bg-orange-950/40";
export const TOW_ROW_STYLE = { background: "rgba(249, 115, 22, 0.12)", borderLeft: "4px solid #f97316" } as const;

export function TowBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-orange-500 px-1.5 py-0.5 text-[10px] font-semibold text-white ${className}`}
    >
      <Truck className="size-3" />
      Guincho
    </span>
  );
}
