/**
 * Campo de valor digitado no padrão brasileiro: aceita vírgula como decimal e ponto como
 * milhar ("1.234,56" -> "1234.56"). Devolve a string já no formato que Number() entende,
 * então o resto do formulário continua igual. Remove letras e outros caracteres.
 */
export function decimalInput(raw: string): string {
  let value = raw.replace(/[^\d.,-]/g, "");
  if (value.includes(",")) {
    // Com vírgula, os pontos são separador de milhar.
    value = value.replace(/\./g, "").replace(",", ".").replace(/,/g, "");
  }
  // Um só ponto decimal.
  const [int, ...rest] = value.split(".");
  return rest.length ? `${int}.${rest.join("")}` : int;
}

/** Converte texto digitado (com vírgula ou ponto) em número; NaN se vazio/ inválido. */
export function parseDecimal(raw: string | number | null | undefined): number {
  if (typeof raw === "number") return raw;
  if (!raw?.trim()) return NaN;
  return Number(decimalInput(raw));
}

/** `{ unitCost }` para mandar ao servidor quando o preço digitado é válido; senão `{}`. */
export function usageUnitCost(raw: string): { unitCost?: number } {
  const value = parseDecimal(raw);
  return Number.isFinite(value) && value >= 0 ? { unitCost: value } : {};
}
