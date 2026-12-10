const fmt = (value: string) => new Date(value).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * Data do projeto para as listas/buscas: entrada na oficina e, se já terminou, a data de
 * finalização — ex.: "Entrada 03/12/2026 · Finalizado 08/12/2026".
 */
export function projectDateLabel(order: { receivedAt?: string | null; createdAt?: string | null; completedAt?: string | null }) {
  const entry = order.receivedAt ?? order.createdAt;
  return [entry ? `Entrada ${fmt(entry)}` : null, order.completedAt ? `Finalizado ${fmt(order.completedAt)}` : null]
    .filter(Boolean)
    .join(" · ");
}
