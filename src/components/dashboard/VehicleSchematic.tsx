"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  inferPosition,
  parsePartPosition,
  PartAxle,
  PartSide,
  POSITION_REQUIRED_PARTS,
  stripLocalPrefix,
  swapPositionWords,
  withPosition as nameWithPosition,
} from "@/lib/part-position";
import { API_URL } from "@/lib/api";
import { Approval, DIAGNOSIS_PART_KEY, DiagnosisSpot, InventoryPart, PART_STATUS_LABELS, PART_STATUS_TONE, VehiclePart } from "@/lib/types";
import styles from "./dashboard.module.css";
import { decimalInput } from "@/lib/decimal-input";
import { RemoveCatalogPartButton } from "@/components/dashboard/RemoveCatalogPartButton";

const HOTSPOT_POSITIONS: Record<string, { x: number; y: number }> = {
  motor: { x: 150, y: 92 },
  arrefecimento: { x: 150, y: 58 },
  bateria: { x: 96, y: 116 },
  eletrica: { x: 204, y: 118 },
  arcondicionado: { x: 150, y: 180 },
  direcao: { x: 104, y: 208 },
  freios: { x: 51, y: 176 },
  suspensao: { x: 222, y: 338 },
  transmissao: { x: 150, y: 266 },
  escapamento: { x: 150, y: 442 },
  pneus: { x: 51, y: 364 },
  combustivel: { x: 212, y: 398 },
  carroceria: { x: 150, y: 300 },
};

const UNRESOLVED_STATUSES = new Set(["CRITICAL", "WARNING", "IN_PROGRESS"]);

function isDiagnosisPart(part: VehiclePart) {
  return part.key === DIAGNOSIS_PART_KEY;
}

/** Pontos do diagnóstico; sem marcação da IA, um ponto geral com a descrição inteira. */
function diagnosisSpots(part: VehiclePart): DiagnosisSpot[] {
  if (part.aiSpots && part.aiSpots.length > 0) return part.aiSpots;
  return [
    {
      zone: "carroceria_geral",
      label: "Diagnóstico",
      x: 150,
      y: 340,
      excerpt: part.note ?? "",
      reason: "A IA ainda não marcou os locais deste diagnóstico. Edite a descrição para ela analisar de novo.",
    },
  ];
}

const BALLOON_WIDTH = 270;

function mediaUrl(url: string) {
  return url.startsWith("http://") || url.startsWith("https://") ? url : `${API_URL}${url}`;
}

function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

// Mesmo padrão de "peça não está na lista? cadastrar nova" já usado no formulário de
// novo problema (OrderDetail) — aqui reaproveitado pros dois formulários de peça deste
// componente (precificar e detalhes), cada um com sua própria instância/estado.
function NewPartInlineForm({
  onCreatePart,
  onCreated,
}: {
  onCreatePart: (data: { name: string; unitCost: string }) => Promise<InventoryPart>;
  onCreated: (part: InventoryPart) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [unitCost, setUnitCost] = useState("");

  async function save() {
    if (!name.trim()) {
      setError("Informe o nome da peça.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const part = await onCreatePart({ name, unitCost });
      onCreated(part);
      setName("");
      setUnitCost("");
      setOpen(false);
    } catch {
      setError("Não foi possível cadastrar a peça.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.fullField}>
      <button
        type="button"
        className={styles.linkButton}
        onClick={() => {
          setError(null);
          setOpen((prev) => !prev);
        }}
      >
        {open ? "Cancelar peça nova" : "+ Peça não está na lista? Cadastrar nova"}
      </button>
      {open && (
        <div className={styles.inlineSubform}>
          <label>
            Nome da peça
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Preço (R$)
            <input type="text" inputMode="decimal" value={unitCost} onChange={(e) => setUnitCost(decimalInput(e.target.value))} />
          </label>
          {error && <div className={styles.formMessage}>{error}</div>}
          <button type="button" className={styles.actionButton} disabled={busy} onClick={save}>
            {busy ? "Salvando..." : "Salvar peça"}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Situação do problema num selo só: concluído / em andamento, ou "Problema identificado"
 * junto com a resposta do cliente (Pendente/Aprovado/Reprovado). Problema já resolvido com
 * a aprovação ainda pendente aparece só como concluído (o reparo não espera aprovação).
 */
function problemStatus(part: VehiclePart, approval: Approval | undefined): { label: string; tone: string } {
  if (part.status === "DONE") return { label: PART_STATUS_LABELS.DONE, tone: "tone-ok" };
  if (part.status === "IN_PROGRESS") return { label: PART_STATUS_LABELS.IN_PROGRESS, tone: `tone-${PART_STATUS_TONE.IN_PROGRESS}` };
  if (part.status === "NOT_INSPECTED") return { label: PART_STATUS_LABELS.NOT_INSPECTED, tone: `tone-${PART_STATUS_TONE.NOT_INSPECTED}` };
  if (!approval) return { label: "Problema identificado", tone: "tone-crit" };
  if (approval.status === "APPROVED") return { label: "Problema identificado · Aprovado", tone: "tone-ok" };
  if (approval.status === "REJECTED") return { label: "Problema identificado · Reprovado", tone: "tone-crit" };
  return { label: "Problema identificado · Pendente", tone: "tone-warn" };
}

/** Descrição sem repetir o nome ("Freios ...: ") nem o "Local: ..." que já está no nome. */
function problemDescription(part: VehiclePart, approval: Approval | undefined) {
  let text = approval?.description ?? part.note ?? "";
  if (approval && text.startsWith(`${part.name}: `)) text = text.slice(part.name.length + 2);
  return stripLocalPrefix(text);
}

/** Eixo/lado atuais do problema: os campos próprios, ou o que dá para deduzir do texto. */
function currentPosition(part: VehiclePart): { axle: PartAxle | ""; side: PartSide | "" } {
  const inferred = inferPosition(`${part.name} ${part.note ?? ""}`);
  return { axle: part.axle ?? inferred.axle, side: part.side ?? inferred.side };
}

function isWheelPart(part: VehiclePart) {
  return ["pneus", "freios", "suspensao"].includes(part.key) || /roda|pneu|freio|suspensao/.test(normalize(`${part.name} ${part.note ?? ""}`));
}

// Eixo/lado definidos à mão ("Editar preço e lado") mandam na bolinha — o texto pode ter
// sido cadastrado errado ("lateral dianteira" num amassado traseiro, por exemplo).
function positionForPart(part: VehiclePart) {
  const pos = textPositionForPart(part);
  const wheel = isWheelPart(part);
  if (part.axle) pos.y = wheel ? (part.axle === "dianteiro" ? 176 : 364) : part.axle === "dianteiro" ? 132 : 392;
  if (part.side) pos.x = part.side === "ambos" ? 150 : wheel ? (part.side === "direito" ? 249 : 51) : part.side === "direito" ? 214 : 86;
  return pos;
}

function textPositionForPart(part: VehiclePart) {
  const base = HOTSPOT_POSITIONS[part.key] ?? HOTSPOT_POSITIONS.carroceria;
  const text = normalize(`${part.name} ${part.note ?? ""}`);
  const pos = { ...base };

  if (part.key === "motor") return { x: 150, y: 92 };

  if (/dianteir|frente|capo|radiador|parachoque dianteiro/.test(text)) pos.y = Math.min(pos.y, 132);
  if (/traseir|atras|porta malas|tanque|parachoque traseiro/.test(text)) pos.y = Math.max(pos.y, 392);
  if (/esquerd|motorista/.test(text)) pos.x = Math.min(pos.x, 86);
  if (/direit|passageiro/.test(text)) pos.x = Math.max(pos.x, 214);

  if (/vidro|para-brisa|parabrisa/.test(text)) {
    pos.x = /lateral|porta|esquerd|direit|motorista|passageiro/.test(text) ? (/direit|passageiro/.test(text) ? 222 : 78) : 150;
    pos.y = /traseir|atras/.test(text) ? 408 : /lateral|porta/.test(text) ? 250 : 154;
  }

  if (/roda|pneu|freio|suspensao/.test(text) || ["pneus", "freios", "suspensao"].includes(part.key)) {
    pos.x = /direit|passageiro/.test(text) ? 249 : 51;
    pos.y = /dianteir|frente/.test(text) ? 176 : 364;
  }

  return pos;
}

export default function VehicleSchematic({
  parts,
  approvals = [],
  canRespond = false,
  canViewPrices = false,
  onRespondApproval,
  canManageMaintenance = false,
  onStartPart,
  onResolvePart,
  canEditPrice = false,
  inventoryParts = [],
  onPriceProblem,
  onUpdateProblem,
  onEditDiagnosis,
  onCreatePart,
  onRemovePart,
  onGeneratePdf,
  extraActions,
}: {
  parts: VehiclePart[];
  approvals?: Approval[];
  canRespond?: boolean;
  canViewPrices?: boolean;
  onGeneratePdf?: () => void;
  onRespondApproval?: (approvalId: string, status: "APPROVED" | "REJECTED", responseNote?: string) => Promise<void>;
  canManageMaintenance?: boolean;
  onStartPart?: (partId: string) => Promise<void>;
  onResolvePart?: (partId: string) => Promise<void>;
  canEditPrice?: boolean;
  inventoryParts?: InventoryPart[];
  // Cadastra peça nova direto do schematic (botões "Adicionar peça"/"Detalhes") — sem
  // isso, os botões "+ cadastrar nova" simplesmente não aparecem (ver uso abaixo).
  onCreatePart?: (data: { name: string; unitCost: string }) => Promise<InventoryPart>;
  // Lixeira ao lado da escolha da peça: tira do cadastro (duplicados). Devolve true se deu certo.
  onRemovePart?: (part: InventoryPart) => Promise<boolean>;
  onPriceProblem?: (
    approvalId: string,
    data: { name?: string; description?: string; axle?: string | null; side?: string | null; laborValue: number; partUsages: { inventoryPartId: string; quantity: number; unitCost?: number }[] }
  ) => Promise<void>;
  onUpdateProblem?: (
    approvalId: string,
    data: { note?: string; partUsages: { inventoryPartId: string; quantity: number; unitCost?: number }[]; files: File[] }
  ) => Promise<void>;
  // Diagnóstico único: edita serviço/descrição (a IA refaz os pontos).
  onEditDiagnosis?: (approvalId: string, data: { service: string; description: string }) => Promise<void>;
  // Ações do projeto mostradas logo abaixo de "Adicionar fotos, peças ou observação"
  // (ex.: "Confirmar retirada").
  extraActions?: React.ReactNode;
}) {
  const withPosition = useMemo(() => parts.filter((p) => HOTSPOT_POSITIONS[p.key] || isDiagnosisPart(p)), [parts]);

  const priorityOrder: Record<string, number> = { CRITICAL: 0, WARNING: 1, IN_PROGRESS: 2, DONE: 3, NOT_INSPECTED: 4 };
  const defaultPart = [...withPosition].sort((a, b) => priorityOrder[a.status] - priorityOrder[b.status])[0];

  const [activeId, setActiveId] = useState<string | undefined>(defaultPart?.id);
  const [rejectNote, setRejectNote] = useState("");
  const [busy, setBusy] = useState<"APPROVED" | "REJECTED" | null>(null);
  const [starting, setStarting] = useState(false);
  const [resolving, setResolving] = useState(false);
  const active = withPosition.find((p) => p.id === activeId) ?? defaultPart;

  const activeMediaIds = new Set(active?.media.map((media) => media.id) ?? []);
  const activeApproval = approvals.find((approval) =>
    active ? approval.partId === active.id || approval.media.some((media) => activeMediaIds.has(media.id)) : false
  );

  // unitCost: preço unitário só deste problema (vem do cadastro ao escolher a peça, editável).
  type UsageRow = { inventoryPartId: string; quantity: string; unitCost: string };
  const partPrice = (id: string) => {
    const cost = inventoryParts.find((part) => part.id === id)?.unitCost;
    return cost != null ? String(cost) : "";
  };

  const [editingPrice, setEditingPrice] = useState(false);
  const [pricingBusy, setPricingBusy] = useState(false);
  const [priceLaborValue, setPriceLaborValue] = useState("");
  const [priceUsages, setPriceUsages] = useState<UsageRow[]>([]);
  // Eixo/lado de qualquer problema (posição da bolinha) — editáveis junto com o preço.
  const [priceAxle, setPriceAxle] = useState<PartAxle | "">("");
  const [priceSide, setPriceSide] = useState<PartSide | "">("");

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsBusy, setDetailsBusy] = useState(false);
  const [detailNote, setDetailNote] = useState("");
  const [detailUsages, setDetailUsages] = useState<UsageRow[]>([]);
  const [detailFiles, setDetailFiles] = useState<File[]>([]);

  // Balão sobre a bolinha do diagnóstico: trecho da descrição + o que a IA identificou.
  const stageRef = useRef<HTMLDivElement>(null);
  const [balloon, setBalloon] = useState<{ partId: string; index: number; left: number; width: number; arrow: number; top: number; below: boolean } | null>(null);
  const balloonSpot = (() => {
    if (!balloon) return null;
    const part = withPosition.find((p) => p.id === balloon.partId);
    return part ? diagnosisSpots(part)[balloon.index] ?? null : null;
  })();

  function openBalloon(partId: string, index: number, target: Element) {
    const stage = stageRef.current;
    if (!stage) return;
    const box = stage.getBoundingClientRect();
    const dot = target.getBoundingClientRect();
    const dotX = dot.left + dot.width / 2 - box.left;
    const dotTop = dot.top - box.top;
    const width = Math.min(BALLOON_WIDTH, box.width - 8);
    const left = Math.max(4, Math.min(dotX - width / 2, box.width - width - 4));
    // Abre em cima da bolinha; só embaixo quando não há espaço visível na tela acima dela.
    const below = dot.top < 210;
    setBalloon({ partId, index, left, width, arrow: dotX - left, top: below ? dot.bottom - box.top + 10 : dotTop - 10, below });
  }

  useEffect(() => {
    if (!balloon) return;
    const close = () => setBalloon(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [balloon]);

  const [editingDiagnosis, setEditingDiagnosis] = useState(false);
  const [diagnosisBusy, setDiagnosisBusy] = useState(false);
  const [diagnosisError, setDiagnosisError] = useState<string | null>(null);
  const [diagnosisService, setDiagnosisService] = useState("");
  const [diagnosisDescription, setDiagnosisDescription] = useState("");

  useEffect(() => {
    setEditingPrice(false);
    setPriceLaborValue(activeApproval?.laborValue != null ? String(activeApproval.laborValue) : "");
    setPriceUsages(
      activeApproval?.partUsages?.map((usage) => ({
        inventoryPartId: usage.inventoryPart.id,
        quantity: String(usage.quantity),
        unitCost: usage.unitCostSnapshot != null ? String(usage.unitCostSnapshot) : "",
      })) ?? []
    );
    if (active) {
      const position = currentPosition(active);
      setPriceAxle(position.axle);
      setPriceSide(position.side);
    }
    setDetailsOpen(false);
    setEditingDiagnosis(false);
    setDiagnosisError(null);
    setDetailNote(activeApproval?.note ?? "");
    setDetailUsages([]);
    setDetailFiles([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeApproval?.id]);

  function addUsageRow(setter: React.Dispatch<React.SetStateAction<UsageRow[]>>) {
    setter((prev) => [...prev, { inventoryPartId: "", quantity: "1", unitCost: "" }]);
  }
  function updateUsageRow(
    setter: React.Dispatch<React.SetStateAction<UsageRow[]>>,
    index: number,
    field: keyof UsageRow,
    value: string
  ) {
    setter((prev) =>
      prev.map((row, i) =>
        i !== index
          ? row
          : field === "inventoryPartId"
            ? // Trocou a peça: o preço volta a ser o do cadastro (e continua editável).
              { ...row, inventoryPartId: value, unitCost: partPrice(value) }
            : { ...row, [field]: value }
      )
    );
  }
  function removeUsageRow(setter: React.Dispatch<React.SetStateAction<UsageRow[]>>, index: number) {
    setter((prev) => prev.filter((_, i) => i !== index));
  }
  function usagesToPayload(rows: UsageRow[]) {
    return rows
      .filter((row) => row.inventoryPartId)
      .map((row) => {
        const unitCost = row.unitCost.trim() ? Number(row.unitCost) : NaN;
        return {
          inventoryPartId: row.inventoryPartId,
          quantity: Number(row.quantity) || 1,
          ...(canViewPrices && Number.isFinite(unitCost) && unitCost >= 0 ? { unitCost } : {}),
        };
      });
  }

  async function savePrice(e: React.FormEvent) {
    e.preventDefault();
    if (!activeApproval || !onPriceProblem) return;
    setPricingBusy(true);
    try {
      // Só mexe na posição (e no texto) se o eixo ou o lado mudou — editar só o preço não muda nada.
      const before = active ? currentPosition(active) : null;
      const positionChanged = Boolean(active && !isDiagnosisPart(active) && before && (before.axle !== priceAxle || before.side !== priceSide));
      let textUpdate: { name?: string; description?: string } = {};
      if (positionChanged && active) {
        if (POSITION_REQUIRED_PARTS.has(active.key) && priceAxle && priceSide) {
          // Freio/pneu/suspensão: nome no formato do cadastro ("Freios traseiro lado direito").
          textUpdate = nameWithPosition(parsePartPosition(active.name).baseName, active.note ?? "", priceAxle, priceSide);
        } else if (active.note && active.note.trim().length >= 4) {
          // Demais: troca as palavras de posição no nome e na observação ("dianteira" → "traseira").
          const to = { axle: priceAxle, side: priceSide };
          textUpdate = { name: swapPositionWords(active.name, to), description: swapPositionWords(active.note, to) };
        }
      }
      await onPriceProblem(activeApproval.id, {
        ...textUpdate,
        ...(positionChanged ? { axle: priceAxle || null, side: priceSide || null } : {}),
        laborValue: Number(priceLaborValue) || 0,
        partUsages: usagesToPayload(priceUsages),
      });
      setEditingPrice(false);
    } finally {
      setPricingBusy(false);
    }
  }

  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!activeApproval || !onUpdateProblem) return;
    setDetailsBusy(true);
    try {
      await onUpdateProblem(activeApproval.id, {
        note: detailNote,
        partUsages: usagesToPayload(detailUsages),
        files: detailFiles,
      });
      setDetailUsages([]);
      setDetailFiles([]);
      setDetailsOpen(false);
    } finally {
      setDetailsBusy(false);
    }
  }

  function startEditingDiagnosis() {
    if (!active) return;
    setDiagnosisService(active.name);
    setDiagnosisDescription(active.note ?? "");
    setDiagnosisError(null);
    setEditingDiagnosis(true);
  }

  async function saveDiagnosis(e: React.FormEvent) {
    e.preventDefault();
    if (!activeApproval || !onEditDiagnosis) return;
    setDiagnosisBusy(true);
    setDiagnosisError(null);
    try {
      await onEditDiagnosis(activeApproval.id, { service: diagnosisService.trim(), description: diagnosisDescription.trim() });
      setBalloon(null);
      setEditingDiagnosis(false);
    } catch (err) {
      setDiagnosisError(err instanceof Error ? err.message : "Não foi possível salvar o diagnóstico.");
    } finally {
      setDiagnosisBusy(false);
    }
  }

  async function respond(status: "APPROVED" | "REJECTED") {
    if (!activeApproval || !onRespondApproval) return;
    if (status === "REJECTED" && !rejectNote.trim()) return;
    setBusy(status);
    try {
      await onRespondApproval(activeApproval.id, status, status === "REJECTED" ? rejectNote : undefined);
      setRejectNote("");
    } finally {
      setBusy(null);
    }
  }

  async function resolve() {
    if (!active || !onResolvePart) return;
    setResolving(true);
    try {
      await onResolvePart(active.id);
    } finally {
      setResolving(false);
    }
  }

  async function start() {
    if (!active || !onStartPart) return;
    setStarting(true);
    try {
      await onStartPart(active.id);
    } finally {
      setStarting(false);
    }
  }

  if (withPosition.length === 0) {
    return (
      <>
        <p className={styles.tlSub}>Nenhum componente inspecionado ainda.</p>
        {extraActions}
      </>
    );
  }

  return (
    <div>
      <div ref={stageRef} className={styles.schematicStage}>
      <div className={styles.carWrap}>
        <svg viewBox="0 0 300 520" role="group" aria-label="Modelo raio-x do veiculo visto de cima com pontos de manutencao">
          <rect x="0" y="0" width="300" height="520" fill="transparent" />
          <image href="/vehicle-xray-top.jpg" x="0" y="0" width="300" height="520" preserveAspectRatio="xMidYMid slice" />

          {withPosition.map((part) => {
            const isActive = part.id === active?.id;
            const tone = PART_STATUS_TONE[part.status];
            const fill = isActive ? "var(--accent-blue)" : tone === "crit" ? "var(--critical)" : tone === "warn" ? "var(--warning)" : "var(--accent-gray)";
            if (isDiagnosisPart(part)) {
              // Diagnóstico único: várias bolinhas (marcadas pela IA), todas do mesmo diagnóstico.
              return (
                <g key={part.id}>
                  {diagnosisSpots(part).map((spot, index) => {
                    const open = balloon?.partId === part.id && balloon.index === index;
                    const select = (target: Element) => {
                      setActiveId(part.id);
                      if (open) setBalloon(null);
                      else openBalloon(part.id, index, target);
                    };
                    return (
                      <g key={`${spot.zone}-${index}`}>
                        {open && <circle cx={spot.x} cy={spot.y} r={14} fill="none" stroke="var(--accent-blue)" strokeWidth={1.6} opacity={0.7} />}
                        <circle
                          className={styles.hotspot}
                          cx={spot.x}
                          cy={spot.y}
                          r={open ? 8.5 : 7}
                          fill={fill}
                          tabIndex={0}
                          role="button"
                          aria-label={`${spot.label}: ver o problema`}
                          aria-expanded={open}
                          onClick={(e) => select(e.currentTarget)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              select(e.currentTarget);
                            }
                          }}
                        />
                      </g>
                    );
                  })}
                </g>
              );
            }
            const pos = positionForPart(part);
            return (
              <g key={part.id}>
                {isActive && <circle cx={pos.x} cy={pos.y} r={14} fill="none" stroke="var(--accent-blue)" strokeWidth={1.6} opacity={0.55} />}
                <circle
                  className={styles.hotspot}
                  cx={pos.x}
                  cy={pos.y}
                  r={isActive ? 8.5 : 7}
                  fill={fill}
                  tabIndex={0}
                  role="button"
                  aria-label={part.name}
                  onClick={() => {
                    setBalloon(null);
                    setActiveId(part.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setBalloon(null);
                      setActiveId(part.id);
                    }
                  }}
                />
              </g>
            );
          })}
        </svg>
      </div>
      {balloon && balloonSpot && (
        <div
          role="dialog"
          aria-label={`Problema: ${balloonSpot.label}`}
          className={`${styles.spotBalloon} ${balloon.below ? styles.spotBalloonBelow : ""}`}
          style={{
            left: balloon.left,
            width: balloon.width,
            ...(balloon.below ? { top: balloon.top } : { top: balloon.top, transform: "translateY(-100%)" }),
            ["--arrow-left" as string]: `${balloon.arrow}px`,
          }}
        >
          <button type="button" className={styles.spotBalloonClose} aria-label="Fechar" onClick={() => setBalloon(null)}>
            ×
          </button>
          <strong className={styles.spotBalloonTitle}>{balloonSpot.label}</strong>
          {balloonSpot.excerpt && <p className={styles.spotBalloonExcerpt}>“{balloonSpot.excerpt}”</p>}
          {balloonSpot.reason && (
            <p className={styles.spotBalloonReason}>
              <span>Análise da IA:</span> {balloonSpot.reason}
            </p>
          )}
        </div>
      )}
      </div>

      {active && (
        <div className={styles.partPanel}>
          {/* Um cabeçalho só (nome + situação) e uma descrição só — antes o mesmo problema
              aparecia duas vezes: o do componente e o da aprovação ("Novo problema identificado"). */}
          {(() => {
            const { label, tone } = problemStatus(active, activeApproval);
            const description = problemDescription(active, activeApproval);
            return (
              <>
                <div className={styles.partPanelHead}>
                  <h3>{isDiagnosisPart(active) ? `Diagnóstico: ${active.name}` : active.name}</h3>
                  <span className={`${styles.badge} ${styles[tone]}`}>
                    <i className={styles.dot} />
                    {label}
                  </span>
                </div>
                {description && <div className={styles.partNote}>{description}</div>}
              </>
            );
          })()}
          <div className={styles.partMeta}>
            <span>Atualizado {new Date(active.updatedAt).toLocaleString("pt-BR")}</span>
            {active.responsible && (
              <span>
                {active.status === "DONE" ? "Concluído por" : active.status === "IN_PROGRESS" ? "Em reparo com" : "Responsável"}: {active.responsible.name}
              </span>
            )}
            {active.warranty && <span>Garantia: {active.warranty}</span>}
          </div>
          {active.media.length > 0 && (
            <div className={styles.mediaGrid}>
              {active.media.map((media) =>
                media.type === "PHOTO" ? (
                  <a key={media.id} href={mediaUrl(media.url)} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={mediaUrl(media.url)} alt={media.label ?? active.name} />
                  </a>
                ) : (
                  <a key={media.id} href={mediaUrl(media.url)} target="_blank" rel="noreferrer">
                    {media.label ?? "Arquivo anexado"}
                  </a>
                )
              )}
            </div>
          )}
          {activeApproval && (
            <div className={styles.problemApproval}>
              {activeApproval.partUsages && activeApproval.partUsages.length > 0 && (
                <div className={styles.partUsageList}>
                  {activeApproval.partUsages.map((usage) => (
                    <span key={usage.id}>
                      {usage.quantity}x {usage.inventoryPart.name}
                    </span>
                  ))}
                </div>
              )}
              {canViewPrices && activeApproval.laborValue != null && <div className={styles.value}>Mão de obra: R$ {activeApproval.laborValue.toFixed(2)}</div>}
              {canViewPrices && activeApproval.partsValue != null && <div className={styles.value}>Peças: R$ {activeApproval.partsValue.toFixed(2)}</div>}
              {canViewPrices && activeApproval.estimatedValue != null && <div className={styles.value}>R$ {activeApproval.estimatedValue.toFixed(2)}</div>}
              {activeApproval.note && (
                <div className={styles.partNote}>
                  <strong>Observação do mecânico:</strong> {activeApproval.note}
                </div>
              )}
              {activeApproval.responseNote && <p className={styles.responseNote}>{activeApproval.responseNote}</p>}
              {canRespond && activeApproval.status === "PENDING" && activeApproval.estimatedValue != null && active.status !== "DONE" && (
                <>
                  <textarea
                    className={styles.rejectReason}
                    placeholder="Motivo da reprovação, se for recusar"
                    value={rejectNote}
                    onChange={(e) => setRejectNote(e.target.value)}
                  />
                  <div className={styles.approvalActions}>
                    <button className={styles.btnApprove} disabled={busy !== null} onClick={() => respond("APPROVED")}>
                      {busy === "APPROVED" ? "Aprovando..." : "Aprovar serviço"}
                    </button>
                    <button className={styles.btnReject} disabled={busy !== null || !rejectNote.trim()} onClick={() => respond("REJECTED")}>
                      {busy === "REJECTED" ? "Reprovando..." : "Reprovar"}
                    </button>
                  </div>
                </>
              )}

              {isDiagnosisPart(active) && canManageMaintenance && onEditDiagnosis && (
                <div className={styles.approvalActions}>
                  {!editingDiagnosis ? (
                    <button className={styles.actionButton} type="button" onClick={startEditingDiagnosis}>
                      Editar serviço e descrição
                    </button>
                  ) : (
                    <form className={styles.formGrid} onSubmit={saveDiagnosis}>
                      <label className={styles.fullField}>
                        Serviço
                        <input value={diagnosisService} onChange={(e) => setDiagnosisService(e.target.value)} maxLength={200} required />
                      </label>
                      <label className={styles.fullField}>
                        Descrição do diagnóstico
                        <textarea
                          value={diagnosisDescription}
                          onChange={(e) => setDiagnosisDescription(e.target.value)}
                          rows={5}
                          minLength={4}
                          required
                        />
                      </label>
                      {diagnosisError && <div className={styles.formMessage}>{diagnosisError}</div>}
                      <button className={styles.actionButton} type="submit" disabled={diagnosisBusy}>
                        {diagnosisBusy ? "Salvando e refazendo as marcações com IA..." : "Salvar diagnóstico"}
                      </button>
                      <button className={styles.linkButton} type="button" onClick={() => setEditingDiagnosis(false)} disabled={diagnosisBusy}>
                        Cancelar
                      </button>
                    </form>
                  )}
                </div>
              )}

              {canEditPrice && onPriceProblem && (
                <div className={styles.approvalActions}>
                  {!editingPrice ? (
                    <button className={styles.actionButton} type="button" onClick={() => setEditingPrice(true)}>
                      {isDiagnosisPart(active)
                        ? activeApproval.estimatedValue != null
                          ? "Editar preço e peças"
                          : "Precificar diagnóstico"
                        : activeApproval.estimatedValue != null
                          ? "Editar preço e lado"
                          : "Precificar problema"}
                    </button>
                  ) : (
                    <form className={styles.formGrid} onSubmit={savePrice}>
                      {!isDiagnosisPart(active) && (
                      <>
                      <label>
                        Posição (frente/trás)
                        <select value={priceAxle} onChange={(e) => setPriceAxle(e.target.value as PartAxle | "")}>
                          <option value="">Não definida</option>
                          <option value="dianteiro">Dianteiro</option>
                          <option value="traseiro">Traseiro</option>
                        </select>
                      </label>
                      <label>
                        Lado
                        <select value={priceSide} onChange={(e) => setPriceSide(e.target.value as PartSide | "")}>
                          <option value="">Não definido</option>
                          <option value="esquerdo">Esquerdo</option>
                          <option value="direito">Direito</option>
                          <option value="ambos">Ambos os lados</option>
                        </select>
                      </label>
                      </>
                      )}
                      <label>
                        Mão de obra
                        <input
                          type="text"
                          inputMode="decimal"
                          value={priceLaborValue}
                          onChange={(e) => setPriceLaborValue(decimalInput(e.target.value))}
                          required
                        />
                      </label>
                      {priceUsages.map((row, index) => (
                        <div key={index} className={styles.fullField}>
                          <label>
                            Peça utilizada
                            <select
                              value={row.inventoryPartId}
                              onChange={(e) => updateUsageRow(setPriceUsages, index, "inventoryPartId", e.target.value)}
                            >
                              <option value="">Nenhuma peça</option>
                              {inventoryParts.filter((part) => part.active || part.id === row.inventoryPartId).map((part) => (
                                <option key={part.id} value={part.id}>
                                  {part.name}
                                  {part.unitCost != null ? ` · R$ ${part.unitCost.toFixed(2)}` : ""}
                                </option>
                              ))}
                            </select>
                            {onRemovePart && (
                              <RemoveCatalogPartButton
                                part={inventoryParts.find((p) => p.id === row.inventoryPartId)}
                                onRemove={onRemovePart}
                                onRemoved={(id) => setPriceUsages((prev) => prev.map((r) => (r.inventoryPartId === id ? { ...r, inventoryPartId: "", unitCost: "" } : r)))}
                              />
                            )}
                          </label>
                          <label>
                            Quantidade
                            <input
                              type="number"
                              min="1"
                              value={row.quantity}
                              onChange={(e) => updateUsageRow(setPriceUsages, index, "quantity", e.target.value)}
                            />
                          </label>
                          {canViewPrices && row.inventoryPartId && (
                            <label>
                              Preço unitário (R$)
                              <input
                                type="text"
                                inputMode="decimal"
                                placeholder="0,00"
                                value={row.unitCost}
                                onChange={(e) => updateUsageRow(setPriceUsages, index, "unitCost", decimalInput(e.target.value))}
                              />
                            </label>
                          )}
                          <button type="button" className={styles.btnReject} onClick={() => removeUsageRow(setPriceUsages, index)}>
                            Remover peça
                          </button>
                        </div>
                      ))}
                      <button type="button" className={styles.actionButton} onClick={() => addUsageRow(setPriceUsages)}>
                        Adicionar peça
                      </button>
                      {onCreatePart && (
                        <NewPartInlineForm
                          onCreatePart={onCreatePart}
                          onCreated={(part) => setPriceUsages((prev) => [...prev, { inventoryPartId: part.id, quantity: "1", unitCost: part.unitCost != null ? String(part.unitCost) : "" }])}
                        />
                      )}
                      <button className={styles.actionButton} type="submit" disabled={pricingBusy}>
                        {pricingBusy ? "Salvando..." : "Salvar preço"}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {canManageMaintenance && onUpdateProblem && (
                <div className={styles.approvalActions}>
                  {!detailsOpen ? (
                    <button className={styles.actionButton} type="button" onClick={() => setDetailsOpen(true)}>
                      Adicionar fotos, peças ou observação
                    </button>
                  ) : (
                    <form className={styles.formGrid} onSubmit={saveDetails}>
                      <label className={styles.fullField}>
                        Observação
                        <textarea value={detailNote} onChange={(e) => setDetailNote(e.target.value)} />
                      </label>
                      {detailUsages.map((row, index) => (
                        <div key={index} className={styles.fullField}>
                          <label>
                            Peça necessária
                            <select
                              value={row.inventoryPartId}
                              onChange={(e) => updateUsageRow(setDetailUsages, index, "inventoryPartId", e.target.value)}
                            >
                              <option value="">Selecione</option>
                              {inventoryParts.filter((part) => part.active || part.id === row.inventoryPartId).map((part) => (
                                <option key={part.id} value={part.id}>
                                  {part.name}
                                </option>
                              ))}
                            </select>
                            {onRemovePart && (
                              <RemoveCatalogPartButton
                                part={inventoryParts.find((p) => p.id === row.inventoryPartId)}
                                onRemove={onRemovePart}
                                onRemoved={(id) => setDetailUsages((prev) => prev.map((r) => (r.inventoryPartId === id ? { ...r, inventoryPartId: "", unitCost: "" } : r)))}
                              />
                            )}
                          </label>
                          <label>
                            Quantidade
                            <input
                              type="number"
                              min="1"
                              value={row.quantity}
                              onChange={(e) => updateUsageRow(setDetailUsages, index, "quantity", e.target.value)}
                            />
                          </label>
                          {canViewPrices && row.inventoryPartId && (
                            <label>
                              Preço unitário (R$)
                              <input
                                type="text"
                                inputMode="decimal"
                                placeholder="0,00"
                                value={row.unitCost}
                                onChange={(e) => updateUsageRow(setDetailUsages, index, "unitCost", decimalInput(e.target.value))}
                              />
                            </label>
                          )}
                          <button type="button" className={styles.btnReject} onClick={() => removeUsageRow(setDetailUsages, index)}>
                            Remover peça
                          </button>
                        </div>
                      ))}
                      <button type="button" className={styles.actionButton} onClick={() => addUsageRow(setDetailUsages)}>
                        Adicionar peça
                      </button>
                      {onCreatePart && (
                        <NewPartInlineForm
                          onCreatePart={onCreatePart}
                          onCreated={(part) => setDetailUsages((prev) => [...prev, { inventoryPartId: part.id, quantity: "1", unitCost: part.unitCost != null ? String(part.unitCost) : "" }])}
                        />
                      )}
                      <label className={styles.fullField}>
                        Fotos
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) => setDetailFiles(Array.from(e.target.files ?? []))}
                        />
                        {detailFiles.length > 0 && <span>{detailFiles.length} imagem(ns) selecionada(s)</span>}
                      </label>
                      <button className={styles.actionButton} type="submit" disabled={detailsBusy}>
                        {detailsBusy ? "Salvando..." : "Salvar detalhes"}
                      </button>
                    </form>
                  )}
                </div>
              )}
              {extraActions}
            </div>
          )}
          {!activeApproval && extraActions}
          {canManageMaintenance && UNRESOLVED_STATUSES.has(active.status) && (
            <div className={styles.approvalActions}>
              {active.status === "IN_PROGRESS" ? (
                <button className={styles.btnApprove} disabled={resolving} onClick={resolve}>
                  {resolving ? "Concluindo..." : "Marcar problema concluído"}
                </button>
              ) : (
                <button
                  className={styles.btnApprove}
                  disabled={starting}
                  onClick={start}
                >
                  {starting ? "Iniciando..." : "Iniciar manutenção"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {onGeneratePdf && (
        <button type="button" className={styles.schematicPdfBtn} onClick={onGeneratePdf}>
          Gerar PDF do projeto
        </button>
      )}
    </div>
  );
}
