// Espelha src/lib/constants.ts do backendmecanic — mudar em um lado exige mudar no outro.

export const SERVICE_ORDER_STATUSES = [
  "SCHEDULED",
  "RECEIVED",
  "AWAITING_DIAGNOSIS",
  "DIAGNOSIS_DONE",
  "AWAITING_APPROVAL",
  "PARTS_REQUESTED",
  "PARTS_RECEIVED",
  "IN_PROGRESS",
  "TESTING",
  "WASHING",
  "FINISHED",
  "READY_FOR_PICKUP",
] as const;
export type ServiceOrderStatus = (typeof SERVICE_ORDER_STATUSES)[number];

// Sequência realmente usada hoje (Kanban e "Avançar etapa") — AWAITING_APPROVAL,
// PARTS_REQUESTED, PARTS_RECEIVED e WASHING saíram do fluxo ativo a pedido do cliente.
// SERVICE_ORDER_STATUSES continua completo (não remova chaves de STATUS_LABELS/STATUS_TONE).
export const ACTIVE_SERVICE_ORDER_STATUSES = [
  "SCHEDULED",
  "RECEIVED",
  "AWAITING_DIAGNOSIS",
  "DIAGNOSIS_DONE",
  "IN_PROGRESS",
  "TESTING",
  // "Finalizado" não é mais uma etapa separada: o botão "Finalizado" leva direto para
  // "Pronto para retirada" (o backend finaliza, cobra, gera o PDF e avisa no WhatsApp).
  "READY_FOR_PICKUP",
] as const;

export const STATUS_LABELS: Record<ServiceOrderStatus, string> = {
  SCHEDULED: "Agendado — aguardando veículo",
  RECEIVED: "Veículo recebido",
  AWAITING_DIAGNOSIS: "Aguardando diagnóstico",
  DIAGNOSIS_DONE: "Diagnóstico concluído",
  AWAITING_APPROVAL: "Aguardando aprovação",
  PARTS_REQUESTED: "Peças solicitadas",
  PARTS_RECEIVED: "Peças recebidas",
  IN_PROGRESS: "Reparação em andamento",
  TESTING: "Testes",
  WASHING: "Lavagem",
  FINISHED: "Finalizado",
  READY_FOR_PICKUP: "Pronto para retirada",
};

// Tom visual de cada status: neutro (recebido), info (em progresso), alerta (parado
// esperando o cliente) ou sucesso (concluído) — mesma regra de 4 cores do dashboard.
export const STATUS_TONE: Record<ServiceOrderStatus, "muted" | "info" | "warn" | "ok"> = {
  SCHEDULED: "warn",
  RECEIVED: "muted",
  AWAITING_DIAGNOSIS: "info",
  DIAGNOSIS_DONE: "info",
  AWAITING_APPROVAL: "warn",
  PARTS_REQUESTED: "info",
  PARTS_RECEIVED: "info",
  IN_PROGRESS: "info",
  TESTING: "info",
  WASHING: "info",
  FINISHED: "ok",
  READY_FOR_PICKUP: "ok",
};

export type PartStatus = "NOT_INSPECTED" | "IN_PROGRESS" | "WARNING" | "CRITICAL" | "DONE";

export const PART_STATUS_LABELS: Record<PartStatus, string> = {
  NOT_INSPECTED: "Não inspecionado",
  IN_PROGRESS: "Em andamento",
  WARNING: "Aguardando aprovação",
  CRITICAL: "Problema encontrado",
  DONE: "Concluído",
};

export const PART_STATUS_TONE: Record<PartStatus, "muted" | "info" | "warn" | "ok" | "crit"> = {
  NOT_INSPECTED: "muted",
  IN_PROGRESS: "info",
  WARNING: "warn",
  CRITICAL: "crit",
  DONE: "ok",
};

export interface User {
  id: string;
  name: string;
  email: string;
  role: "CUSTOMER" | "MECHANIC" | "ADMIN";
  roleId?: string | null;
  phone?: string | null;
  commissionRate?: number | null;
  avatarUrl?: string | null;
  // false = desativado (ex-funcionário): não consegue mais entrar.
  active?: boolean;
}

/** Dono do veículo (usuário) com o cadastro de cliente (CRM), quando houver. */
export interface VehicleOwner {
  id: string;
  name: string;
  email?: string;
  phone?: string | null;
  client?: { id: string; name: string; phone?: string | null; whatsapp?: string | null; email?: string | null; cpfCnpj?: string | null } | null;
}

export interface Vehicle {
  id: string;
  brand: string;
  model: string;
  year?: number | null;
  engine?: string | null;
  plate?: string | null;
  chassi?: string | null;
  renavam?: string | null;
  color?: string | null;
  fuelType?: string | null;
  version?: string | null;
  mileage: number;
  owner?: VehicleOwner;
  // Só na busca global: projetos do veículo (mais recentes primeiro).
  serviceOrders?: { id: string; code: string; receivedAt?: string | null; completedAt?: string | null }[];
}

export interface Media {
  id: string;
  url: string;
  type: "PHOTO" | "VIDEO" | "AUDIO" | "DOCUMENT";
  label?: string | null;
  isDeliveryPhoto?: boolean;
  isDamagePhoto?: boolean;
  // Assinatura do cliente desenhada na tela: CHECKIN (entrada) | DELIVERY (retirada).
  signatureKind?: "CHECKIN" | "DELIVERY" | null;
  createdAt: string;
}

export interface TimelineEvent {
  id: string;
  title: string;
  description?: string | null;
  // Observação digitada ao avançar etapa / finalizar a entrega (listada com data no PDF).
  note?: string | null;
  occurredAt: string;
  done: boolean;
  media: Media[];
  author?: { name: string } | null;
}

export interface VehiclePart {
  id: string;
  key: string;
  name: string;
  status: PartStatus;
  note?: string | null;
  wearLevel?: number | null;
  warranty?: string | null;
  warrantyMonths?: number | null;
  warrantyStartAt?: string | null;
  warrantyExpiresAt?: string | null;
  updatedAt: string;
  responsible?: { name: string } | null;
  // Posição da bolinha no modelo do veículo; quando definidos, valem mais que o texto.
  axle?: "dianteiro" | "traseiro" | null;
  side?: "esquerdo" | "direito" | "ambos" | null;
  // Diagnóstico único (key "diagnostico"): pontos que a IA marcou a partir da descrição.
  aiSpots?: DiagnosisSpot[] | null;
  media: Media[];
}

/** Ponto do diagnóstico no modelo do veículo (coordenadas no SVG 300×520). */
export interface DiagnosisSpot {
  zone: string;
  label: string;
  x: number;
  y: number;
  /** Trecho da descrição que fala deste local. */
  excerpt: string;
  /** O que a IA identificou e por que marcou aqui. */
  reason: string;
}

/** VehiclePart.key do diagnóstico único do projeto (serviço livre + descrição + IA). */
export const DIAGNOSIS_PART_KEY = "diagnostico";

export interface ExpiringWarrantyPart extends VehiclePart {
  serviceOrder: {
    id: string;
    code: string;
    vehicle: { id: string; brand: string; model: string; plate?: string | null; owner: { id: string; name: string; phone?: string | null } };
  };
}

export interface Approval {
  id: string;
  partId?: string | null;
  title: string;
  description: string;
  note?: string | null;
  laborValue?: number | null;
  partsValue?: number | null;
  estimatedValue?: number | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  responseNote?: string | null;
  stockAppliedAt?: string | null;
  createdAt: string;
  respondedAt?: string | null;
  media: Media[];
  partUsages?: ProblemPartUsage[];
}

// Retrato read-only devolvido por /api/public/share/:token (link de acompanhamento sem
// login) — deliberadamente mais enxuto que ServiceOrder, sem nada operacional interno.
export interface PublicServiceOrder {
  code: string;
  status: ServiceOrderStatus;
  progress: number;
  receivedAt: string;
  completedAt?: string | null;
  deliveryDescription?: string | null;
  deliveryExtraValue?: number | null;
  linkExpiresAt: string;
  vehicle: {
    brand: string;
    model: string;
    year?: number | null;
    plate?: string | null;
    mileage: number;
    ownerName?: string | null;
  };
  timelineEvents: {
    id: string;
    title: string;
    description?: string | null;
    occurredAt: string;
    done: boolean;
    media: Media[];
  }[];
  parts: {
    id: string;
    key: string;
    name: string;
    status: PartStatus;
    note?: string | null;
    axle?: "dianteiro" | "traseiro" | null;
    side?: "esquerdo" | "direito" | "ambos" | null;
    aiSpots?: DiagnosisSpot[] | null;
    warranty?: string | null;
    updatedAt: string;
    media: Media[];
  }[];
  approvals: {
    id: string;
    partId?: string | null;
    title: string;
    description: string;
    status: "PENDING" | "APPROVED" | "REJECTED";
    laborValue?: number | null;
    partsValue?: number | null;
    estimatedValue?: number | null;
    note?: string | null;
    responseNote?: string | null;
    createdAt: string;
    partUsages: { id: string; quantity: number; partName: string }[];
    media: Media[];
  }[];
  media: Media[];
}

export interface ServiceOrder {
  // Projeto de guincho (form simplificado): aba "Guinchos" e destaque laranja nos projetos.
  isTow?: boolean;
  id: string;
  code: string;
  // SS (solicitação de serviço) — opcional, informado na abertura do projeto.
  ssNumber?: string | null;
  status: ServiceOrderStatus;
  progress: number;
  estimatedMin?: number | null;
  estimatedMax?: number | null;
  scheduledAt?: string | null;
  receivedAt: string;
  completedAt?: string | null;
  deliveryDescription?: string | null;
  deliveryExtraValue?: number | null;
  // "Confirmar retirada": quando o veículo pronto saiu da empresa, a descrição e quem confirmou.
  pickedUpAt?: string | null;
  pickupDescription?: string | null;
  pickupConfirmedByName?: string | null;
  // "Dar baixa" — projeto concluído e removido da lista/kanban de projetos em andamento.
  archivedAt?: string | null;
  vehicle: Vehicle;
  timelineEvents: TimelineEvent[];
  parts: VehiclePart[];
  approvals: Approval[];
  media: Media[];

  // Gaps SIGMA (Fase 1) — todos opcionais para não quebrar telas que já consomem ServiceOrder.
  consultantId?: string | null;
  consultant?: { id: string; name: string } | null;
  estimatorId?: string | null;
  estimator?: { id: string; name: string } | null;
  technicianId?: string | null;
  technician?: { id: string; name: string } | null;
  priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  deliveryForecastAt?: string | null;
  deliveryForecastReason?: string | null;
  currentSectorId?: string | null;
  currentSector?: Sector | null;
  hasInsurance?: boolean;
  insuranceCompanyId?: string | null;
  insuranceCompany?: InsuranceCompany | null;
  claimNumber?: string | null;
  deductibleAmount?: number | null;
  serviceType?: string | null;
  authorizationNumber?: string | null;
  // Funcionários associados (admin associa). Funcionário não-admin só vê os projetos dele.
  assignees?: ServiceOrderAssignee[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ServiceOrderAssignee {
  id: string;
  userId: string;
  user: { id: string; name: string };
}

export interface AssignableStaff {
  id: string;
  name: string;
  role: string;
  roleLabel: string;
}

// --- Gaps SIGMA (fases 1-8) -------------------------------------------------

export const SERVICE_ORDER_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type ServiceOrderPriority = (typeof SERVICE_ORDER_PRIORITIES)[number];

// Nomenclatura pedida pelo cliente: Urgente > Comum > Estável > Fácil (do mais pro
// menos urgente) — mapeada sobre o enum já existente (URGENT|NORMAL|HIGH|LOW).
export const PRIORITY_LABELS: Record<ServiceOrderPriority, string> = {
  URGENT: "Urgente",
  NORMAL: "Comum",
  HIGH: "Estável",
  LOW: "Fácil",
};

// Maior = mais urgente — usado para ordenar a Lista de projetos (urgentes em cima).
export const PRIORITY_RANK: Record<ServiceOrderPriority, number> = {
  URGENT: 3,
  NORMAL: 2,
  HIGH: 1,
  LOW: 0,
};

// Uma cor por nível, pra identificação visual rápida na Lista de projetos.
export const PRIORITY_BG: Record<ServiceOrderPriority, string> = {
  URGENT: "#fee2e2",
  NORMAL: "#dbeafe",
  HIGH: "#dcfce7",
  LOW: "#f1f5f9",
};

export const PRIORITY_BORDER: Record<ServiceOrderPriority, string> = {
  URGENT: "#ef4444",
  NORMAL: "#3b82f6",
  HIGH: "#22c55e",
  LOW: "#94a3b8",
};

export interface InsuranceCompany {
  id: string;
  legalName: string;
  tradeName?: string | null;
  cnpj?: string | null;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  phone?: string | null;
  email?: string | null;
  contactName?: string | null;
  accredited: boolean;
  active: boolean;
  notes?: string | null;
  createdAt: string;
}

export interface Sector {
  id: string;
  name: string;
  storeId?: string | null;
  isSystem: boolean;
  active: boolean;
}

export interface ServiceCatalogItem {
  id: string;
  code?: string | null;
  category?: string | null;
  name: string;
  description?: string | null;
  standardTimeMin?: number | null;
  hourlyRate?: number | null;
  standardPrice?: number | null;
  sector?: string | null;
  active: boolean;
}

export const ESTIMATE_STATUSES = [
  "DRAFT",
  "AWAITING_APPROVAL",
  "APPROVED",
  "PARTIALLY_APPROVED",
  "REJECTED",
  "SUPPLEMENT_REQUESTED",
  "CANCELLED",
  "CONVERTED",
] as const;
export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number];

export const ESTIMATE_STATUS_LABELS: Record<EstimateStatus, string> = {
  DRAFT: "Rascunho",
  AWAITING_APPROVAL: "Aguardando aprovação",
  APPROVED: "Aprovado",
  PARTIALLY_APPROVED: "Parcialmente aprovado",
  REJECTED: "Recusado",
  SUPPLEMENT_REQUESTED: "Complemento solicitado",
  CANCELLED: "Cancelado",
  CONVERTED: "Convertido em OS",
};

export interface EstimateItem {
  id: string;
  description: string;
  classification: "REPAIR" | "REPLACE" | "REUSE" | "PENDING";
  quantity: number;
  unitValue: number;
  totalValue: number;
  approvalId?: string | null;
}

export interface Estimate {
  id: string;
  code: string;
  serviceOrderId: string;
  serviceOrder?: { id: string; code: string; vehicle: Vehicle };
  insuranceCompanyId?: string | null;
  insuranceCompany?: InsuranceCompany | null;
  status: EstimateStatus;
  validUntil?: string | null;
  laborTotal: number;
  partsTotal: number;
  materialsTotal: number;
  thirdPartyTotal: number;
  discountAmount: number;
  taxAmount: number;
  deductibleAmount: number;
  totalAmount: number;
  notes?: string | null;
  items: EstimateItem[];
  createdAt: string;
}

export const INSPECTION_STATUSES = ["TO_SCHEDULE", "SCHEDULED", "DONE", "RESCHEDULED", "CANCELLED", "ADJUSTMENT_PENDING"] as const;
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];

export const INSPECTION_STATUS_LABELS: Record<InspectionStatus, string> = {
  TO_SCHEDULE: "A marcar",
  SCHEDULED: "Marcada",
  DONE: "Realizada",
  RESCHEDULED: "Reagendada",
  CANCELLED: "Cancelada",
  ADJUSTMENT_PENDING: "Pendente de ajuste",
};

export interface InspectionIssue {
  id: string;
  item: string;
  description?: string | null;
  responsible?: { id: string; name: string } | null;
  dueDate?: string | null;
  status: "OPEN" | "IN_PROGRESS" | "RESOLVED";
}

export interface Inspection {
  id: string;
  serviceOrder: { id: string; code: string; vehicle: Vehicle };
  insuranceCompany?: InsuranceCompany | null;
  inspector?: { id: string; name: string } | null;
  scheduledAt?: string | null;
  location?: string | null;
  type?: string | null;
  status: InspectionStatus;
  result?: string | null;
  notes?: string | null;
  issues: InspectionIssue[];
}

export interface TimeEntry {
  id: string;
  employeeId: string;
  employee?: { id: string; name: string };
  serviceOrderId?: string | null;
  serviceOrder?: { id: string; code: string } | null;
  serviceId?: string | null;
  service?: { id: string; name: string; standardTimeMin?: number | null } | null;
  sector?: string | null;
  startedAt: string;
  endedAt?: string | null;
  pausedMinutes: number;
  status: "RUNNING" | "PAUSED" | "DONE";
  notes?: string | null;
}

export interface CapacityPanel {
  byEmployee: { employeeId: string; name: string; weeklyHours: number; allocatedHours: number; freeHours: number }[];
  bySector: { sector: string; allocatedHours: number }[];
}

export interface AppNotification {
  id: string;
  type: string;
  entity?: string | null;
  entityId?: string | null;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entity: string;
  entityId: string;
  before?: string | null;
  after?: string | null;
  user?: { id: string; name: string } | null;
  createdAt: string;
}

export interface InventoryPart {
  id: string;
  name: string;
  sku?: string | null;
  description?: string | null;
  // Preço da peça (cobrado nos projetos e sugerido no PDV). Não há controle de estoque.
  unitCost: number;
  preferredSupplierId?: string | null;
  photoUrl?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProblemPartUsage {
  id: string;
  inventoryPartId: string;
  quantity: number;
  unitCostSnapshot: number;
  inventoryPart: InventoryPart;
}

export interface FinancialEntry {
  id: string;
  type: "INCOME" | "EXPENSE";
  category: string;
  description: string;
  amount: number;
  createdBy?: { id: string; name: string } | null;
  occurredAt: string;
  createdAt: string;
}

export interface Permission {
  id: string;
  resource: string;
  action: string;
  description?: string | null;
}

export interface Role {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isSystem: boolean;
  baseRole: "MECHANIC" | "ADMIN";
  allowedTabs: string[];
  // Relatórios e alertas (vazio = vê tudo) — ver lib/access.ts.
  reportSections?: string[];
  expenseSectors?: string[];
  alertTypes?: string[];
  createdAt: string;
  _count?: { users: number };
}

export interface Client {
  id: string;
  userId?: string | null;
  name: string;
  cpfCnpj?: string | null;
  rg?: string | null;
  birthDate?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  addressLine?: string | null;
  zipCode?: string | null;
  city?: string | null;
  state?: string | null;
  company?: string | null;
  clientType: "INDIVIDUAL" | "COMPANY";
  notes?: string | null;
  internalNotes?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

// Versões resumidas — o endpoint de detalhe do cliente não inclui os relacionamentos
// aninhados completos (timeline, peças, aprovações) que o ServiceOrder/QuoteRequest
// completos têm, só os campos próprios da OS/solicitação.
export interface ClientServiceOrderSummary {
  id: string;
  code: string;
  status: ServiceOrderStatus;
  progress: number;
  receivedAt: string;
  completedAt?: string | null;
  vehicleId: string;
}

export interface ClientQuoteRequestSummary {
  id: string;
  problemDescription: string;
  status: QuoteRequestStatus;
  scheduledAt?: string | null;
  createdAt: string;
  vehicleId: string;
}

export interface ClientDetail extends Client {
  vehicles: Vehicle[];
  serviceOrders: ClientServiceOrderSummary[];
  quoteRequests: ClientQuoteRequestSummary[];
  totalSpent: number;
  lastVisit?: string | null;
}

// Financeiro
export interface BankAccount {
  id: string;
  name: string;
  bank?: string | null;
  agency?: string | null;
  accountNumber?: string | null;
  initialBalance: number;
  currentBalance: number;
  active: boolean;
}

export type PayableStatus = "PENDING" | "PAID" | "OVERDUE" | "CANCELLED";
export type ReceivableStatus = "PENDING" | "RECEIVED" | "OVERDUE" | "CANCELLED";

export interface AccountPayable {
  id: string;
  description: string;
  category: string;
  payeeName: string;
  amount: number;
  dueDate: string;
  paidAt?: string | null;
  paidAmount?: number | null;
  status: PayableStatus;
  paymentMethod?: string | null;
  bankAccountId?: string | null;
  bankAccount?: BankAccount | null;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  notes?: string | null;
  // Preenchido quando esta conta nasceu de um boleto de nota fiscal.
  invoice?: { id: string; number?: string | null } | null;
  // Classificação (category = categoria/natureza da operação) e dados do documento.
  expenseGroup?: string | null;
  expenseDescription?: string | null;
  expenseSector?: string | null;
  invoiceNumber?: string | null;
  issueDate?: string | null;
  documentNumber?: string | null;
  store?: { id: string; name: string } | null;
  createdBy?: { id: string; name: string } | null;
}

// Totais do topo de Contas a pagar/receber: em aberto (pendentes + vencidas), só as
// vencidas, e já quitado (pago/recebido — valor efetivo).
export interface SettlementSummary {
  open: { total: number; count: number };
  overdue: { total: number; count: number };
  settled: { total: number; count: number };
}

// Aviso da aba Contas a pagar: vencidas e que vencem nos próximos `dueSoonDays` dias.
export interface PayableDueWarnings {
  dueSoonDays: number;
  overdue: { total: number; count: number };
  dueSoon: { total: number; count: number };
}

// Classificações de despesa já usadas (ficam salvas para os próximos lançamentos).
export interface ExpenseClassifications {
  categories: string[];
  groups: string[];
  sectors: string[];
  descriptions: { group: string; name: string }[];
  groupCategories: { group: string; name: string }[];
}

export interface AccountReceivable {
  id: string;
  description: string;
  category: string;
  clientId?: string | null;
  client?: { id: string; name: string } | null;
  serviceOrderId?: string | null;
  // SS e data de finalização da OS (colunas "SS" e "Data").
  serviceOrder?: {
    id: string;
    code: string;
    ssNumber?: string | null;
    completedAt?: string | null;
    insuranceCompany?: { legalName: string; tradeName?: string | null } | null;
  } | null;
  amount: number;
  // Projeto com seguro: valor total do projeto e a franquia descontada (amount = bruto - franquia).
  orderGrossAmount?: number | null;
  deductibleAmount?: number | null;
  // Prazo — null = sem prazo (já conta como vencida até alguém definir).
  dueDate: string | null;
  receivedAt?: string | null;
  receivedAmount?: number | null;
  status: ReceivableStatus;
  paymentMethod?: string | null;
  payer?: string | null;
  bankAccountId?: string | null;
  bankAccount?: BankAccount | null;
  installmentNumber?: number | null;
  installmentTotal?: number | null;
  notes?: string | null;
  // Nota(s) fiscal(is) ligada(s) ao recebimento (coluna "Nota").
  invoices?: { id: string; number?: string | null }[];
  createdAt?: string;
}

export interface CashFlowTimelinePoint {
  date: string;
  in: number;
  out: number;
  balance: number;
}

export interface CashFlow {
  initialBalance: number;
  totalIn: number;
  totalOut: number;
  finalBalance: number;
  timeline: CashFlowTimelinePoint[];
  partsCost: number;
  // Lançamentos brutos do período — cada um editável (ver api.updatePayable /
  // updateReceivable / updateFinancialEntry).
  receivables: AccountReceivable[];
  payables: AccountPayable[];
  entries: FinancialEntry[];
}

// Dados do PDF financeiro (GET /api/reports/financial). Com restrictedSectors, o cargo só vê
// as despesas desses setores: sem receitas, lançamentos manuais nem saldos bancários.
export interface FinancialReportData {
  restrictedSectors: string[] | null;
  cashFlow: Omit<CashFlow, "initialBalance" | "finalBalance"> & { initialBalance: number | null; finalBalance: number | null };
  dre: DRE;
  openPayables: AccountPayable[];
  openReceivables: AccountReceivable[];
}

export interface DRE {
  grossRevenue: number;
  totalExpenses: number;
  netResult: number;
  revenueByCategory: { category: string; amount: number }[];
  expensesByCategory: { category: string; amount: number }[];
}

// Fiscal
export type InvoiceType = "NFE" | "NFSE" | "NFCE";
export type InvoiceStatus = "DRAFT" | "PENDING" | "ISSUED" | "CANCELLED" | "ERROR";

export interface Invoice {
  id: string;
  type: InvoiceType;
  status: InvoiceStatus;
  number?: string | null;
  series?: string | null;
  accessKey?: string | null;
  operationNature?: string | null;
  provider: string;
  issuerName?: string | null;
  issuerDocument?: string | null;
  recipientName?: string | null;
  recipientDocument?: string | null;
  paymentMethod?: string | null;
  description?: string | null;
  expenseGroup?: string | null;
  expenseDescription?: string | null;
  expenseSector?: string | null;
  bankAccountId?: string | null;
  totalAmount: number;
  discountAmount?: number | null;
  taxAmount?: number | null;
  issueDate?: string | null;
  cancelledAt?: string | null;
  errorMessage?: string | null;
  client?: { id: string; name: string } | null;
  serviceOrder?: { id: string; code: string } | null;
  createdAt: string;
  // Boletos gerados a partir desta nota (paymentMethod "Boleto" + quantidade de
  // parcelas informada no cadastro) — ver AccountPayable.invoiceId no backend.
  payables?: AccountPayable[];
}

export interface ExtractedInvoiceData {
  type: InvoiceType;
  number: string | null;
  series: string | null;
  accessKey: string | null;
  operationNature: string | null;
  issuerName: string | null;
  issuerDocument: string | null;
  recipientName: string | null;
  recipientDocument: string | null;
  paymentMethod: string | null;
  description: string;
  totalAmount: number | null;
  discountAmount: number | null;
  taxAmount: number | null;
  issueDate: string | null;
}

// Compras e fornecedores
export interface Supplier {
  id: string;
  name: string;
  cpfCnpj?: string | null;
  contactName?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  notes?: string | null;
  active: boolean;
  createdAt: string;
}

export type PurchaseOrderStatus = "DRAFT" | "SENT" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";

export interface PurchaseOrderItem {
  id: string;
  inventoryPartId: string;
  inventoryPart: InventoryPart;
  quantity: number;
  unitCost: number;
  receivedQty: number;
}

export interface PurchaseOrder {
  id: string;
  code: string;
  supplierId: string;
  supplier: Supplier;
  status: PurchaseOrderStatus;
  notes?: string | null;
  expectedDate?: string | null;
  sentAt?: string | null;
  createdAt: string;
  items: PurchaseOrderItem[];
}


// Agenda
export type BayType = "BAY" | "LIFT";

export interface Bay {
  id: string;
  name: string;
  type: BayType;
  active: boolean;
}

export type AppointmentStatus = "SCHEDULED" | "CONFIRMED" | "IN_PROGRESS" | "DONE" | "CANCELLED" | "NO_SHOW";
export type AppointmentType = "SERVICE" | "PICKUP" | "DROPOFF";

export interface Appointment {
  id: string;
  title: string;
  vehicleId?: string | null;
  vehicle?: Vehicle | null;
  clientId?: string | null;
  client?: { id: string; name: string } | null;
  serviceOrderId?: string | null;
  serviceOrder?: { id: string; code: string; status: string } | null;
  mechanicId?: string | null;
  mechanic?: { id: string; name: string } | null;
  bayId?: string | null;
  bay?: Bay | null;
  type: AppointmentType;
  driverId?: string | null;
  driver?: { id: string; name: string } | null;
  startAt: string;
  estimatedDurationMin: number;
  status: AppointmentStatus;
  notes?: string | null;
  // Tarefa de motorista: de onde retirar e onde entregar o veículo.
  pickupLocation?: string | null;
  dropoffLocation?: string | null;
}

export interface MechanicWorkload {
  mechanicId: string;
  mechanicName: string;
  appointments: number;
  totalMinutes: number;
}

export interface BayOccupancy {
  bay: Bay;
  appointments: Appointment[];
}

// PDV / Balcão
export type CounterSaleStatus = "COMPLETED" | "CANCELLED";

export interface CounterSaleItem {
  id: string;
  inventoryPartId: string;
  inventoryPart: InventoryPart;
  quantity: number;
  unitPrice: number;
}

export interface CounterSale {
  id: string;
  code: string;
  clientId?: string | null;
  client?: { id: string; name: string } | null;
  customerName?: string | null;
  status: CounterSaleStatus;
  paymentMethod?: string | null;
  bankAccountId?: string | null;
  bankAccount?: BankAccount | null;
  totalAmount: number;
  createdAt: string;
  cancelledAt?: string | null;
  items: CounterSaleItem[];
}

// Relatórios / Dashboard
// Blocos que o cargo não libera (Role.reportSections) vêm como null.
export interface DashboardReport {
  revenue: { total: number; count: number; ticketMedio: number } | null;
  approvalStats: { approved: number; rejected: number; total: number; rate: number } | null;
  quoteStats: { accepted: number; declined: number; total: number; rate: number } | null;
  mechanicProductivity: { mechanicId: string; mechanicName: string; completedParts: number }[] | null;
  // Peças usadas em projetos no período (substitui os antigos giro de estoque / ponto mínimo).
  partsUsage: {
    totalValue: number;
    totalQuantity: number;
    topParts: { partId: string; name: string; quantity: number; value: number }[];
  } | null;
}

// Histórico de veículo
export interface VehicleHistory {
  vehicle: { id: string; brand: string; model: string; year?: number | null; plate?: string | null; mileage: number; owner: { id: string; name: string; phone?: string | null } };
  serviceOrders: ClientServiceOrderSummary[];
  totalSpent: number;
  lastServiceAt?: string | null;
  monthsSinceLastService: number | null;
  revisionDue: boolean;
}

export interface RevisionAlert {
  vehicle: { id: string; brand: string; model: string; year?: number | null; plate?: string | null };
  owner: { id: string; name: string; phone?: string | null };
  lastServiceAt: string;
  monthsSinceLastService: number;
}

// Comissão de mecânico
export type CommissionStatus = "PENDING" | "PAID" | "CANCELLED";

export interface Commission {
  id: string;
  mechanicId: string;
  mechanic: { id: string; name: string; commissionRate?: number | null };
  approvalId?: string | null;
  approval?: { id: string; title: string; estimatedValue?: number | null; laborValue?: number | null } | null;
  serviceOrderId: string;
  serviceOrder: { id: string; code: string };
  basisType: "APPROVAL_ESTIMATE" | "APPROVAL_LABOR" | "ORDER_TOTAL";
  baseAmount: number;
  rate: number;
  amount: number;
  status: CommissionStatus;
  paidAt?: string | null;
  createdAt: string;
}

// Lojas (multi-loja)
export interface Store {
  id: string;
  name: string;
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  phone?: string | null;
  active: boolean;
}

export type QuoteRequestStatus = "PENDING" | "ACCEPTED" | "DECLINED";

export interface QuoteRequest {
  id: string;
  problemDescription: string;
  problemKey?: string | null;
  problemName?: string | null;
  preferredDates: string;
  status: QuoteRequestStatus;
  scheduledAt?: string | null;
  initialValue?: number | null;
  declineReason?: string | null;
  createdAt: string;
  respondedAt?: string | null;
  customer: { id: string; name: string; email: string; phone?: string | null };
  mechanic?: { id: string; name: string } | null;
  vehicle: Vehicle;
  serviceOrder?: { id: string; code: string; status: ServiceOrderStatus } | null;
}

// --- Caminhões (controle de pilotagem) --------------------------------------

export interface Truck {
  id: string;
  plate: string;
  brand?: string | null;
  model?: string | null;
  year?: number | null;
  assignedEmployeeId?: string | null;
  assignedEmployee?: { id: string; name: string; phone?: string | null } | null;
  active: boolean;
  notes?: string | null;
  createdAt: string;
  // Pilotagem em andamento (0 ou 1 item) — vem junto na listagem para saber se o
  // caminhão está disponível sem uma chamada extra por caminhão.
  trips?: TruckTrip[];
  // Km de devolução da última pilotagem finalizada (para corrigir se foi digitada errado).
  lastKm?: number | null;
}

export type TruckTripStatus = "IN_PROGRESS" | "COMPLETED";

export interface TruckTrip {
  id: string;
  truckId: string;
  truck?: Truck;
  driverId: string;
  driver?: { id: string; name: string };
  status: TruckTripStatus;
  startedAt: string;
  startKm: number;
  startFuelLevel: string;
  startCondition?: string | null;
  startPhotoUrl?: string | null;
  endedAt?: string | null;
  endKm?: number | null;
  endFuelLevel?: string | null;
  endCondition?: string | null;
  endPhotoUrl?: string | null;
  notes?: string | null;
}

export interface TruckWithTrips extends Truck {
  trips: TruckTrip[];
}

export type ConsumptionAlertType = "CONSUMO_ALTO" | "CONSUMO_BAIXO" | "PRECO_ACIMA_MEDIA";

export interface ConsumptionAlert {
  type: ConsumptionAlertType;
  message: string;
}

export interface TruckRefueling {
  id: string;
  truckId: string;
  truck?: { id: string; plate: string; brand?: string | null; model?: string | null };
  tripId: string;
  driverId: string;
  driver?: { id: string; name: string };
  photoUrl: string;
  // Foto do painel/hodômetro no abastecimento (opcional — registros antigos não têm).
  panelPhotoUrl?: string | null;
  currentKm: number;
  referenceKm: number;
  liters: number;
  amountPaid: number;
  pricePerLiter?: number | null;
  kmPerLiter?: number | null;
  notes?: string | null;
  createdAt: string;
  // Só vem preenchido para o admin — mecânico não recebe este campo na resposta.
  alerts?: ConsumptionAlert[];
}

// --- Reconhecimento de painel do caminhão / bomba de combustível por IA -----

export interface RecognizedTruckPanel {
  km: number | null;
  fuelLevel: string | null;
  confidence: "LOW" | "MEDIUM" | "HIGH";
}

export interface RecognizedFuelPump {
  amountPaid: number | null;
  liters: number | null;
  pricePerLiter: number | null;
  confidence: "LOW" | "MEDIUM" | "HIGH";
}

// --- Reconhecimento de veículo por IA ---------------------------------------

export interface DetectedVehicleProblem {
  description: string;
  location?: string | null;
  severity?: "LOW" | "MEDIUM" | "HIGH" | null;
}

export interface RecognizedVehicleData {
  brand: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  plate: string | null;
  visibleProblems: DetectedVehicleProblem[];
  confidence: "LOW" | "MEDIUM" | "HIGH";
  // Placa legível na foto → consultada em base externa; quando FOUND, marca/modelo/ano/cor
  // acima já vêm de lá (não do palpite da IA).
  plateLookupStatus?: PlateLookupStatus;
  plateLookup?: PlateLookupResult | null;
}

export type PlateLookupStatus = "FOUND" | "NOT_FOUND" | "NOT_CONFIGURED" | "INVALID_PLATE" | "ERROR";

export interface PlateLookupResult {
  plate: string;
  brand: string | null;
  model: string | null;
  version: string | null;
  year: number | null;
  modelYear: number | null;
  color: string | null;
  fuelType: string | null;
  chassi: string | null;
  city: string | null;
  state: string | null;
}

// Quem pagou a conta a receber (informado em "Receber").
export const RECEIVABLE_PAYER_LABELS: Record<string, string> = {
  LOCALIZA: "Localiza",
  PESSOA_JURIDICA: "Pessoa jurídica",
  ALD_AUTOMOTIVE: "ALD Automotive",
  PLATAFORMA: "Plataforma",
  SEGURADORA: "Seguradora",
};

// Nome de um pagador já gravado — inclui opções antigas que saíram da lista (ex.: Edenred).
export function receivablePayerLabel(payer: string) {
  return RECEIVABLE_PAYER_LABELS[payer] ?? ({ EDENRED: "Edenred" } as Record<string, string>)[payer] ?? payer;
}
