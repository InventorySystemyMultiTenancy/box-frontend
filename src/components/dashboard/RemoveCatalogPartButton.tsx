"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { InventoryPart } from "@/lib/types";

/**
 * Lixeira ao lado da escolha de peça/serviço: tira o item escolhido do cadastro (para limpar
 * duplicados). Não apaga de projetos antigos — o item só deixa de aparecer para escolher.
 * `onRemove` faz a chamada e devolve true se deu certo.
 */
export function RemoveCatalogPartButton({
  part,
  onRemove,
  onRemoved,
}: {
  part: InventoryPart | undefined;
  onRemove: (part: InventoryPart) => Promise<boolean>;
  onRemoved?: (partId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (!part) return null;

  async function handleClick() {
    if (!part) return;
    const ok = confirm(
      `Excluir "${part.name}" do cadastro?\n\nEle some da lista de peças/serviços para escolher. Projetos que já usaram continuam com ele.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      if (await onRemove(part)) onRemoved?.(part.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={busy}
      title={`Excluir "${part.name}" do cadastro (duplicado, por exemplo)`}
      aria-label={`Excluir ${part.name} do cadastro`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        border: "1px solid rgba(220, 38, 38, 0.4)",
        color: "#dc2626",
        background: "transparent",
        borderRadius: "0.4rem",
        padding: "0.3rem 0.5rem",
        fontSize: "0.75rem",
        fontWeight: 600,
        cursor: busy ? "wait" : "pointer",
        whiteSpace: "nowrap",
      }}
    >
      <Trash2 style={{ width: 14, height: 14 }} />
      {busy ? "Excluindo..." : "Excluir"}
    </button>
  );
}
