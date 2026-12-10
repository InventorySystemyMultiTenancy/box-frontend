import type { ExpenseClassifications, FinancialReportData, PayableDueWarnings, SettlementSummary, VehicleOwner } from "@/lib/types";
import type { ReportAccess } from "@/lib/access";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit & { timeoutMs?: number } = {}, token?: string | null): Promise<T> {
  const { timeoutMs, ...init } = options;
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  // Prazo opcional: no celular uma requisição pode ficar "pendurada" sem resposta nem erro
  // (rede trocando, aba voltando do fundo) — com prazo ela falha e quem chamou tenta de novo.
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      // Nunca usa resposta guardada pelo navegador: ela vinha com um X-Renewed-Token
      // antigo e o site trocava o token bom por um velho/vencido (ver AuthProvider).
      cache: "no-store",
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
      headers: {
        ...(init.body && !isFormData ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch (err) {
    if (controller?.signal.aborted) throw new ApiError("O servidor demorou para responder. Tente novamente.", 0);
    throw err;
  } finally {
    clearTimeout(timer);
  }

  // Sessão deslizante: o servidor manda um token novo enquanto a pessoa usa o sistema.
  const renewed = res.headers.get("X-Renewed-Token");
  if (renewed && token && typeof window !== "undefined") {
    // Vai junto o token usado na requisição: o AuthProvider só aceita a renovação se ele
    // ainda for o token atual (resposta atrasada de uma sessão antiga não sobrescreve).
    window.dispatchEvent(new CustomEvent(TOKEN_RENEWED_EVENT, { detail: { token: renewed, previous: token } }));
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Token vencido/conta desativada no meio do uso: avisa o AuthProvider, que limpa a
    // sessão e manda pro login (em vez de cada tela só começar a dar erro).
    if (res.status === 401 && token && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { reason: data.error, token } }));
    }
    throw new ApiError(data.error || "Não foi possível completar a solicitação.", res.status);
  }
  return data as T;
}

/** Momento de emissão (iat, em segundos) gravado no token; 0 se não der para ler. */
export function tokenIssuedAt(token: string | null | undefined): number {
  try {
    const part = token?.split(".")[1];
    if (!part) return 0;
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.iat === "number" ? payload.iat : 0;
  } catch {
    return 0;
  }
}

export const AUTH_EXPIRED_EVENT = "box:auth-expired";
// Token renovado pelo servidor (cabeçalho X-Renewed-Token) — o AuthProvider troca o token.
export const TOKEN_RENEWED_EVENT = "box:token-renewed";
// Disparado ao marcar alerta como lido — o contador do sininho (dashboard/layout) recarrega.
export const ALERTS_CHANGED_EVENT = "box:alerts-changed";

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; user: { id: string; name: string; email: string; role: string } }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  registerCustomer: (payload: { name: string; email: string; password: string; phone?: string }) =>
    request<{ token: string; user: { id: string; name: string; email: string; role: string } }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  users: (token: string) => request<{ users: unknown[] }>("/api/auth/users", {}, token),

  // Número enviador dos avisos automáticos no WhatsApp (aba Usuários, só admin).
  whatsappConnection: (token: string) =>
    request<{ configured: boolean; state: string | null; number: string | null; error?: string }>("/api/whatsapp/connection", {}, token),
  whatsappConnect: (token: string) =>
    request<{ state: string; qrBase64: string | null; pairingCode: string | null }>("/api/whatsapp/connect", { method: "POST" }, token),
  whatsappDisconnect: (token: string) => request<{ state: string }>("/api/whatsapp/disconnect", { method: "POST" }, token),

  createUser: (
    payload: {
      name: string;
      email: string;
      password: string;
      phone?: string;
      role: "CUSTOMER" | "MECHANIC" | "ADMIN";
      roleId?: string;
      commissionRate?: number;
    },
    token: string
  ) =>
    request<{ user: { id: string; name: string; email: string; role: string; roleId?: string | null; phone?: string | null; commissionRate?: number | null } }>(
      "/api/auth/users",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      token
    ),

  updateUser: (
    id: string,
    payload: {
      name?: string;
      email?: string;
      password?: string;
      phone?: string | null;
      role?: "CUSTOMER" | "MECHANIC" | "ADMIN";
      roleId?: string | null;
      commissionRate?: number | null;
      active?: boolean;
    },
    token: string
  ) =>
    request<{ user: unknown }>(
      `/api/auth/users/${id}`,
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),

  changeMyPassword: (payload: { currentPassword: string; newPassword: string }, token: string) =>
    request<{ ok: true }>("/api/auth/me/password", { method: "PATCH", body: JSON.stringify(payload) }, token),

  forgotPassword: (email: string) =>
    request<{ ok: true }>("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) }),

  resetPassword: (resetToken: string, password: string) =>
    request<{ ok: true }>("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token: resetToken, password }) }),

  me: (token: string) =>
    request<{ user: { id: string; name: string; email: string; role: string; avatarUrl?: string | null } }>("/api/auth/me", { timeoutMs: 15000 }, token),

  updateMyAvatar: (file: File, token: string) => {
    const form = new FormData();
    form.append("avatar", file);
    return request<{ user: { id: string; name: string; email: string; role: string; avatarUrl?: string | null } }>(
      "/api/auth/me/avatar",
      { method: "PATCH", body: form },
      token
    );
  },

  team: () => request<{ team: { id: string; name: string; role: string; avatarUrl: string | null }[] }>("/api/team"),

  serviceOrders: (token: string, params: { includeArchived?: boolean } = {}) =>
    request<{ orders: unknown[] }>(`/api/service-orders${toQuery({ includeArchived: params.includeArchived ? "true" : undefined })}`, {}, token),

  // Concluídos/com baixa — paginado e com busca no servidor (aba "Concluídos" e histórico do cliente).
  serviceOrderHistory: (token: string, params: { q?: string; page?: number; pageSize?: number } = {}) =>
    request<{ orders: unknown[]; pagination: Pagination }>(`/api/service-orders${toQuery({ scope: "history", ...params })}`, {}, token),

  uploadSignature: (orderId: string, kind: "CHECKIN" | "DELIVERY", signature: Blob, token: string) => {
    const form = new FormData();
    form.append("kind", kind);
    form.append("signature", signature, "assinatura.png");
    return request<{ media: unknown }>(`/api/service-orders/${orderId}/signature`, { method: "POST", body: form }, token);
  },

  homeKpis: (token: string) => request<{ kpis: unknown }>("/api/reports/kpis", {}, token),

  serviceOrder: (id: string, token: string) => request<{ order: unknown }>(`/api/service-orders/${id}`, {}, token),

  // Link público de acompanhamento (botão "Compartilhar" dentro do projeto) — deixa o
  // cliente ver o andamento sem login, por até 30 dias.
  getShareLink: (orderId: string, token: string) =>
    request<{ link: { token: string; expiresAt: string } | null }>(`/api/service-orders/${orderId}/share-link`, {}, token),

  createShareLink: (orderId: string, token: string) =>
    request<{ link: { token: string; expiresAt: string } }>(`/api/service-orders/${orderId}/share-link`, { method: "POST" }, token),

  revokeShareLink: (orderId: string, token: string) =>
    request<void>(`/api/service-orders/${orderId}/share-link`, { method: "DELETE" }, token),

  // Sem token de autenticação — a própria página pública em /acompanhar/[token] chama
  // isso antes de qualquer login existir.
  publicShareOrder: (shareToken: string) => request<{ order: unknown }>(`/api/public/share/${shareToken}`),

  respondApproval: (orderId: string, approvalId: string, status: "APPROVED" | "REJECTED", token: string, responseNote?: string) =>
    request(`/api/service-orders/${orderId}/approvals/${approvalId}`, {
      method: "PATCH",
      body: JSON.stringify({ status, responseNote }),
    }, token),

  // Avança a etapa da OS — usado pelo drag do Kanban (sem foto) e pelo botão
  // "Avançar etapa" dentro do projeto (com foto opcional documentando a etapa).
  updateOrderStatus: (orderId: string, status: string, token: string, photo?: File | null, note?: string) => {
    if (photo) {
      const form = new FormData();
      form.append("status", status);
      form.append("photo", photo);
      if (note) form.append("note", note);
      return request<{ order: unknown; event: unknown }>(`/api/service-orders/${orderId}/status`, { method: "PATCH", body: form }, token);
    }
    return request<{ order: unknown; event: unknown }>(`/api/service-orders/${orderId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status, note: note || undefined }),
    }, token);
  },

  createProblem: (
    orderId: string,
    payload: {
      // Sem key = diagnóstico único do projeto (name = serviço, texto livre).
      key?: string;
      name: string;
      description: string;
      wearLevel?: string;
      estimatedValue?: string;
      laborValue?: string;
      partUsages?: { inventoryPartId: string; quantity: number; unitCost?: number }[];
      // Freio/pneu/suspensão: eixo e lado (posição da bolinha no modelo do veículo).
      axle?: string;
      side?: string;
      files: File[];
    },
    token: string
  ) => {
    const form = new FormData();
    if (payload.key) form.append("key", payload.key);
    if (payload.axle) form.append("axle", payload.axle);
    if (payload.side) form.append("side", payload.side);
    form.append("name", payload.name);
    form.append("description", payload.description);
    if (payload.wearLevel) form.append("wearLevel", payload.wearLevel);
    if (payload.estimatedValue) form.append("estimatedValue", payload.estimatedValue);
    if (payload.laborValue) form.append("laborValue", payload.laborValue);
    if (payload.partUsages) form.append("partUsages", JSON.stringify(payload.partUsages));
    payload.files.forEach((file) => form.append("files", file));

    return request<{ part: unknown; approval: unknown; event: unknown }>(
      `/api/service-orders/${orderId}/parts/problems`,
      { method: "POST", body: form },
      token
    );
  },

  // Diagnóstico único: muda serviço/descrição — a IA refaz os pontos no modelo do veículo.
  editDiagnosis: (orderId: string, approvalId: string, payload: { service: string; description: string }, token: string) =>
    request<{ part: unknown; approval: unknown; event: unknown }>(
      `/api/service-orders/${orderId}/parts/problems/${approvalId}/diagnosis`,
      { method: "PATCH", body: JSON.stringify(payload), timeoutMs: 60000 },
      token
    ),

  updateProblemDetails: (
    orderId: string,
    approvalId: string,
    payload: { note?: string; partUsages?: { inventoryPartId: string; quantity: number; unitCost?: number }[]; files?: File[] },
    token: string
  ) => {
    const form = new FormData();
    if (payload.note !== undefined) form.append("note", payload.note);
    if (payload.partUsages && payload.partUsages.length > 0) form.append("partUsages", JSON.stringify(payload.partUsages));
    (payload.files ?? []).forEach((file) => form.append("files", file));

    return request<{ approval: unknown; event: unknown }>(
      `/api/service-orders/${orderId}/parts/problems/${approvalId}/updates`,
      { method: "POST", body: form },
      token
    );
  },

  finalizeOrder: (
    orderId: string,
    payload: {
      description?: string;
      extraValue?: string;
      photo?: File | null;
      signature?: Blob | null;
      // Cobrança gerada na entrega (vira conta a receber).
      paymentMethod?: string;
      installments?: number;
      firstDueDate?: string;
      bankAccountId?: string;
    },
    token: string
  ) => {
    const form = new FormData();
    if (payload.description) form.append("description", payload.description);
    if (payload.extraValue) form.append("extraValue", payload.extraValue);
    if (payload.photo) form.append("photo", payload.photo);
    if (payload.signature) form.append("signature", payload.signature, "assinatura.png");
    if (payload.paymentMethod) form.append("paymentMethod", payload.paymentMethod);
    if (payload.installments) form.append("installments", String(payload.installments));
    if (payload.firstDueDate) form.append("firstDueDate", payload.firstDueDate);
    if (payload.bankAccountId) form.append("bankAccountId", payload.bankAccountId);

    // reportUrl: PDF de finalização gerado no servidor (null se falhou) — vai no WhatsApp.
    return request<{ order: unknown; reportUrl: string | null }>(
      `/api/service-orders/${orderId}/finalize`,
      { method: "PATCH", body: form },
      token
    );
  },

  setOrderAssignees: (orderId: string, userIds: string[], token: string) =>
    request<{ assignees: unknown[] }>(
      `/api/service-orders/${orderId}/assignees`,
      { method: "PUT", body: JSON.stringify({ userIds }) },
      token
    ),

  assignableStaff: (token: string) => request<{ staff: unknown[] }>("/api/team/assignable", {}, token),

  // "Confirmar retirada" de um projeto pronto para retirada — devolve o PDF atualizado.
  confirmPickup: (orderId: string, description: string, token: string) =>
    request<{ order: unknown; reportUrl: string | null }>(
      `/api/service-orders/${orderId}/pickup`,
      { method: "PATCH", body: JSON.stringify({ description: description.trim() || undefined }) },
      token
    ),

  archiveServiceOrder: (orderId: string, token: string) =>
    request<{ order: unknown }>(`/api/service-orders/${orderId}/archive`, { method: "PATCH" }, token),

  deleteServiceOrder: (orderId: string, token: string) =>
    request<{ ok: true }>(`/api/service-orders/${orderId}`, { method: "DELETE" }, token),

  resolvePart: (orderId: string, partId: string, token: string) =>
    request<{ part: unknown; event: unknown }>(
      `/api/service-orders/${orderId}/parts/${partId}/resolve`,
      { method: "POST" },
      token
    ),

  startPart: (orderId: string, partId: string, token: string) =>
    request<{ part: unknown; event: unknown; order: unknown }>(
      `/api/service-orders/${orderId}/parts/${partId}/start`,
      { method: "POST" },
      token
    ),

  // "Peças do serviço": valor unitário/quantidade de uma peça de um problema (só neste projeto).
  updatePartUsage: (orderId: string, approvalId: string, usageId: string, payload: { unitCost: number; quantity?: number }, token: string) =>
    request<{ approval: unknown; event: unknown }>(
      `/api/service-orders/${orderId}/parts/problems/${approvalId}/usages/${usageId}`,
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),

  // "Valores do projeto": corrige só a mão de obra de um problema (qualquer status).
  updateProblemLabor: (orderId: string, approvalId: string, laborValue: number, token: string) =>
    request<{ approval: unknown; event: unknown }>(
      `/api/service-orders/${orderId}/parts/problems/${approvalId}/labor`,
      { method: "PATCH", body: JSON.stringify({ laborValue }) },
      token
    ),

  priceProblem: (
    orderId: string,
    approvalId: string,
    payload: { name?: string; description?: string; axle?: string | null; side?: string | null; laborValue: number; partUsages: { inventoryPartId: string; quantity: number; unitCost?: number }[] },
    token: string
  ) =>
    request<{ approval: unknown; part: unknown; event: unknown }>(
      `/api/service-orders/${orderId}/parts/problems/${approvalId}/pricing`,
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),

  inventoryParts: (token: string) => request<{ parts: unknown[] }>("/api/inventory-parts", {}, token),

  // "Excluir do cadastro": desativa a peça (some das listas; projetos antigos continuam com ela).
  deactivateInventoryPart: (id: string, token: string) => {
    const form = new FormData();
    form.append("active", "false");
    return request<{ part: unknown }>(`/api/inventory-parts/${id}`, { method: "PATCH", body: form }, token);
  },

  saveInventoryPart: (
    payload: {
      id?: string;
      name: string;
      sku?: string;
      description?: string;
      unitCost: string;
      preferredSupplierId?: string;
      active?: boolean;
      photo?: File | null;
    },
    token: string
  ) => {
    const form = new FormData();
    form.append("name", payload.name);
    if (payload.sku) form.append("sku", payload.sku);
    if (payload.description) form.append("description", payload.description);
    form.append("unitCost", payload.unitCost);
    if (payload.preferredSupplierId) form.append("preferredSupplierId", payload.preferredSupplierId);
    if (payload.active != null) form.append("active", String(payload.active));
    if (payload.photo) form.append("photo", payload.photo);
    return request<{ part: unknown }>(
      payload.id ? `/api/inventory-parts/${payload.id}` : "/api/inventory-parts",
      { method: payload.id ? "PATCH" : "POST", body: form },
      token
    );
  },

  financeSummary: (token: string, params: { from?: string; to?: string } = {}) =>
    request<{ summary: unknown; entries: unknown[]; monthly: unknown[] }>(`/api/finance/summary${toQuery(params)}`, {}, token),

  expenseCategories: (token: string) => request<{ categories: string[] }>("/api/finance/expense-categories", {}, token),

  createExpense: (payload: { category: string; description: string; amount: number; occurredAt?: string }, token: string) =>
    request<{ entry: unknown }>("/api/finance/expenses", { method: "POST", body: JSON.stringify(payload) }, token),

  updateExpense: (id: string, payload: { category?: string; description?: string; amount?: number; occurredAt?: string }, token: string) =>
    request<{ entry: unknown }>(`/api/finance/expenses/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  deleteExpense: (id: string, token: string) =>
    request<void>(`/api/finance/expenses/${id}`, { method: "DELETE" }, token),

  // Admin: gastos de todo mundo (scope "mine" = só os dele). Funcionário: sempre os seus.
  // Com pageSize: só a página (lista da aba); `total` (soma) e `count` são do período inteiro.
  myExpenses: (token: string, params: { from?: string; to?: string; scope?: "mine"; pageSize?: number } = {}) =>
    request<{ entries: unknown[]; total: number; count?: number }>(`/api/finance/my-expenses${toQuery(params)}`, {}, token),

  updateFinancialEntry: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ entry: unknown }>(`/api/finance/entries/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  quoteRequests: (token: string, status?: string) =>
    request<{ requests: unknown[] }>(`/api/quote-requests${status ? `?status=${status}` : ""}`, {}, token),

  createQuoteRequest: (
    payload: {
      vehicle: { brand: string; model: string; year?: number | null; engine?: string; plate?: string; mileage?: number };
      problemKey?: string;
      problemName?: string;
      problemDescription: string;
      preferredDates: string;
    },
    token: string
  ) => request<{ request: unknown }>("/api/quote-requests", { method: "POST", body: JSON.stringify(payload) }, token),

  acceptQuoteRequest: (id: string, payload: { scheduledAt: string; initialValue?: number }, token: string) =>
    request<{ request: unknown }>(
      `/api/quote-requests/${id}/accept`,
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),

  declineQuoteRequest: (id: string, payload: { declineReason?: string }, token: string) =>
    request<{ request: unknown }>(
      `/api/quote-requests/${id}/decline`,
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),

  mePermissions: (token: string) =>
    request<{ permissions: string[]; allowedTabs: string[]; reportAccess?: ReportAccess }>("/api/auth/me/permissions", { timeoutMs: 15000 }, token),

  // PDF financeiro do período — já recortado pelos setores de despesa do cargo.
  financialReport: (token: string, params: { from?: string; to?: string }) =>
    request<{ report: FinancialReportData }>(`/api/reports/financial${toQuery(params)}`, {}, token),

  clients: (token: string, params: { q?: string; page?: number; pageSize?: number } = {}) => {
    const search = new URLSearchParams();
    if (params.q) search.set("q", params.q);
    if (params.page) search.set("page", String(params.page));
    if (params.pageSize) search.set("pageSize", String(params.pageSize));
    const qs = search.toString();
    return request<{ items: unknown[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } }>(
      `/api/clients${qs ? `?${qs}` : ""}`,
      {},
      token
    );
  },

  client: (id: string, token: string) => request<{ client: unknown }>(`/api/clients/${id}`, {}, token),

  createClient: (payload: Record<string, unknown>, token: string) =>
    request<{ client: unknown }>("/api/clients", { method: "POST", body: JSON.stringify(payload) }, token),

  updateClient: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ client: unknown }>(`/api/clients/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveClient: (id: string, token: string) =>
    request<void>(`/api/clients/${id}`, { method: "DELETE" }, token),

  roles: (token: string) => request<{ roles: unknown[] }>("/api/roles", {}, token),

  createRole: (payload: { name: string; description?: string; baseRole: "MECHANIC" | "ADMIN" }, token: string) =>
    request<{ role: unknown }>("/api/roles", { method: "POST", body: JSON.stringify(payload) }, token),

  updateRole: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      baseRole?: "MECHANIC" | "ADMIN";
      allowedTabs?: string[];
      reportSections?: string[];
      expenseSectors?: string[];
      alertTypes?: string[];
    },
    token: string
  ) => request<{ role: unknown }>(`/api/roles/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  deleteRole: (id: string, token: string) => request<void>(`/api/roles/${id}`, { method: "DELETE" }, token),

  rolePermissions: (id: string, token: string) =>
    request<{ permissions: unknown[] }>(`/api/roles/${id}/permissions`, {}, token),

  setRolePermissions: (id: string, permissionIds: string[], token: string) =>
    request<{ permissions: unknown[] }>(
      `/api/roles/${id}/permissions`,
      { method: "PUT", body: JSON.stringify({ permissionIds }) },
      token
    ),

  permissionCatalog: (token: string) => request<{ permissions: unknown[] }>("/api/permissions", {}, token),

  // Financeiro — contas bancárias
  bankAccounts: (token: string) => request<{ accounts: unknown[] }>("/api/finance/bank-accounts", {}, token),

  createBankAccount: (payload: Record<string, unknown>, token: string) =>
    request<{ account: unknown }>("/api/finance/bank-accounts", { method: "POST", body: JSON.stringify(payload) }, token),

  updateBankAccount: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ account: unknown }>(`/api/finance/bank-accounts/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveBankAccount: (id: string, token: string) =>
    request<void>(`/api/finance/bank-accounts/${id}`, { method: "DELETE" }, token),

  // Financeiro — contas a pagar
  payables: (
    token: string,
    params: {
      status?: string;
      category?: string;
      from?: string;
      to?: string;
      payeeName?: string;
      invoiceNumber?: string;
      sector?: string;
      group?: string;
      // Filtros da tela: emissão da nota (dia), duplicata, valor, data de pagamento (dia), observação.
      issueDate?: string;
      documentNumber?: string;
      amount?: string;
      paidDate?: string;
      notes?: string;
      // "open" = a pagar (pendente/vencida), "paid" = pagas.
      situation?: "open" | "paid";
      // Período (from/to) pelo vencimento (padrão), pela data em que foi pago ou pela emissão da nota.
      dateField?: "dueDate" | "paidAt" | "issueDate";
      page?: number;
      pageSize?: number;
    } = {}
  ) => request<{ items: unknown[]; pagination: Pagination }>(`/api/finance/payables${toQuery(params)}`, {}, token),

  // Categorias/grupos/descrições/setores já usados — sugestões dos formulários de despesa.
  expenseClassifications: (token: string) =>
    request<ExpenseClassifications>("/api/finance/payables/classifications", {}, token),

  // "Grupos e categorias": cada alteração devolve as classificações atualizadas.
  createExpenseGroup: (name: string, token: string) =>
    request<ExpenseClassifications>("/api/finance/payables/classifications/groups", { method: "POST", body: JSON.stringify({ name }) }, token),
  renameExpenseGroup: (oldName: string, name: string, token: string) =>
    request<ExpenseClassifications>("/api/finance/payables/classifications/groups", { method: "PATCH", body: JSON.stringify({ oldName, name }) }, token),
  deleteExpenseGroup: (name: string, token: string) =>
    request<ExpenseClassifications>(`/api/finance/payables/classifications/groups?${new URLSearchParams({ name })}`, { method: "DELETE" }, token),
  createExpenseCategory: (group: string, name: string, token: string) =>
    request<ExpenseClassifications>("/api/finance/payables/classifications/categories", { method: "POST", body: JSON.stringify({ group, name }) }, token),
  renameExpenseCategory: (group: string, oldName: string, name: string, token: string) =>
    request<ExpenseClassifications>(
      "/api/finance/payables/classifications/categories",
      { method: "PATCH", body: JSON.stringify({ group, oldName, name }) },
      token
    ),
  deleteExpenseCategory: (group: string, name: string, token: string) =>
    request<ExpenseClassifications>(`/api/finance/payables/classifications/categories?${new URLSearchParams({ group, name })}`, { method: "DELETE" }, token),

  // Totais do topo (em aberto / vencido / já pago) — mesmos filtros da lista, sem situação.
  payablesSummary: (token: string, params: Record<string, string | undefined> = {}) =>
    request<{ summary: SettlementSummary }>(`/api/finance/payables/summary${toQuery(params)}`, {}, token),

  payableDueWarnings: (token: string) =>
    request<{ warnings: PayableDueWarnings }>("/api/finance/payables/due-warnings", {}, token),

  createPayables: (payload: Record<string, unknown>, token: string) =>
    request<{ installments: unknown[] }>("/api/finance/payables", { method: "POST", body: JSON.stringify(payload) }, token),

  payPayable: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ payable: unknown }>(`/api/finance/payables/${id}/pay`, { method: "POST", body: JSON.stringify(payload) }, token),

  // "Marcar como pagas": baixa várias contas em aberto com a data de hoje e o valor cheio.
  // Data por conta (YYYY-MM-DD); sem paidAt, a conta é baixada com a data de hoje.
  payManyPayables: (items: { id: string; paidAt?: string }[], token: string) =>
    request<{ paid: number; skipped: number }>("/api/finance/payables/pay-many", { method: "POST", body: JSON.stringify({ items }) }, token),

  cancelPayable: (id: string, token: string) =>
    request<{ payable: unknown }>(`/api/finance/payables/${id}/cancel`, { method: "POST" }, token),

  // Exclusão definitiva (também de conta já paga).
  deletePayable: (id: string, token: string) => request<void>(`/api/finance/payables/${id}`, { method: "DELETE" }, token),

  updatePayable: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ payable: unknown }>(`/api/finance/payables/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  // Financeiro — contas a receber
  // q: busca por descrição (placa), código da OS, placa ou cliente.
  receivables: (token: string, params: { status?: string; q?: string; category?: string; clientId?: string; from?: string; to?: string; dateField?: string; page?: number; pageSize?: number } = {}) =>
    request<{ items: unknown[]; pagination: Pagination }>(`/api/finance/receivables${toQuery(params)}`, {}, token),

  // Totais do topo (em aberto / vencido / já recebido) — mesmos filtros da lista, sem status.
  receivablesSummary: (token: string, params: Record<string, string | undefined> = {}) =>
    request<{ summary: SettlementSummary }>(`/api/finance/receivables/summary${toQuery(params)}`, {}, token),

  createReceivables: (payload: Record<string, unknown>, token: string) =>
    request<{ installments: unknown[] }>("/api/finance/receivables", { method: "POST", body: JSON.stringify(payload) }, token),

  createReceivableFromServiceOrder: (payload: { serviceOrderId: string; dueDate: string }, token: string) =>
    request<{ receivable: unknown }>("/api/finance/receivables/from-service-order", { method: "POST", body: JSON.stringify(payload) }, token),

  receiveReceivable: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ receivable: unknown }>(`/api/finance/receivables/${id}/receive`, { method: "POST", body: JSON.stringify(payload) }, token),

  // Coluna "Prazo": data (YYYY-MM-DD) ou null para tirar o prazo (a conta fica vencida).
  setReceivableDueDate: (id: string, dueDate: string | null, token: string) =>
    request<{ receivable: unknown }>(`/api/finance/receivables/${id}/due-date`, { method: "PATCH", body: JSON.stringify({ dueDate }) }, token),

  // "Marcar como recebidas": data por conta (YYYY-MM-DD); sem receivedAt, data de hoje.
  receiveManyReceivables: (items: { id: string; receivedAt?: string }[], token: string) =>
    request<{ received: number; skipped: number }>("/api/finance/receivables/receive-many", { method: "POST", body: JSON.stringify({ items }) }, token),

  cancelReceivable: (id: string, token: string) =>
    request<{ receivable: unknown }>(`/api/finance/receivables/${id}/cancel`, { method: "POST" }, token),

  // Exclusão definitiva (também de conta já recebida).
  deleteReceivable: (id: string, token: string) => request<void>(`/api/finance/receivables/${id}`, { method: "DELETE" }, token),

  updateReceivable: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ receivable: unknown }>(`/api/finance/receivables/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  // Financeiro — fluxo de caixa e DRE
  cashFlow: (token: string, params: { from?: string; to?: string } = {}) =>
    request<{ cashFlow: unknown }>(`/api/finance/cash-flow${toQuery(params)}`, {}, token),

  dre: (token: string, params: { from?: string; to?: string } = {}) =>
    request<{ dre: unknown }>(`/api/finance/dre${toQuery(params)}`, {}, token),

  // Fiscal — notas fiscais
  invoices: (
    token: string,
    params: {
      status?: string;
      type?: string;
      clientName?: string;
      number?: string;
      orderCode?: string;
      date?: string;
      // "true": só notas ainda livres para ligar a um recebimento (sem conta a receber/pagar).
      unlinked?: string;
      page?: number;
      pageSize?: number;
    } = {}
  ) => request<{ items: unknown[]; pagination: Pagination }>(`/api/invoices${toQuery(params)}`, {}, token),

  createInvoice: (payload: Record<string, unknown>, token: string) =>
    request<{ invoice: unknown }>("/api/invoices", { method: "POST", body: JSON.stringify(payload) }, token),

  // matchClient: false = não procura/cadastra o destinatário como cliente (nota de compra
  // lida dentro da conta a pagar — o destinatário é a própria oficina).
  extractInvoice: (photo: File, token: string, options: { matchClient?: boolean } = {}) => {
    const form = new FormData();
    form.append("photo", photo);
    return request<{
      extracted: {
        type: "NFE" | "NFSE" | "NFCE";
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
      };
      clientId: string | null;
      clientName: string | null;
      clientCreated: boolean;
    }>(`/api/invoices/extract${options.matchClient === false ? "?matchClient=false" : ""}`, { method: "POST", body: form }, token);
  },

  issueInvoice: (id: string, token: string) =>
    request<{ invoice: unknown }>(`/api/invoices/${id}/issue`, { method: "POST" }, token),

  cancelInvoice: (id: string, token: string) =>
    request<{ invoice: unknown }>(`/api/invoices/${id}/cancel`, { method: "POST" }, token),

  // Fornecedores
  suppliers: (token: string, params: { q?: string; page?: number; pageSize?: number } = {}) =>
    request<{ items: unknown[]; pagination: Pagination }>(`/api/suppliers${toQuery(params)}`, {}, token),

  supplier: (id: string, token: string) => request<{ supplier: unknown }>(`/api/suppliers/${id}`, {}, token),

  createSupplier: (payload: Record<string, unknown>, token: string) =>
    request<{ supplier: unknown }>("/api/suppliers", { method: "POST", body: JSON.stringify(payload) }, token),

  updateSupplier: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ supplier: unknown }>(`/api/suppliers/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveSupplier: (id: string, token: string) =>
    request<void>(`/api/suppliers/${id}`, { method: "DELETE" }, token),

  // Compras
  purchaseOrders: (token: string, params: { status?: string; supplierId?: string; page?: number; pageSize?: number } = {}) =>
    request<{ items: unknown[]; pagination: Pagination }>(`/api/purchase-orders${toQuery(params)}`, {}, token),

  purchaseOrder: (id: string, token: string) => request<{ order: unknown }>(`/api/purchase-orders/${id}`, {}, token),

  createPurchaseOrder: (payload: Record<string, unknown>, token: string) =>
    request<{ order: unknown }>("/api/purchase-orders", { method: "POST", body: JSON.stringify(payload) }, token),

  sendPurchaseOrder: (id: string, token: string) =>
    request<{ order: unknown }>(`/api/purchase-orders/${id}/send`, { method: "POST" }, token),

  receivePurchaseOrder: (id: string, payload: { items: { itemId: string; receivedQty: number }[] }, token: string) =>
    request<{ order: unknown }>(`/api/purchase-orders/${id}/receive`, { method: "POST", body: JSON.stringify(payload) }, token),

  cancelPurchaseOrder: (id: string, token: string) =>
    request<{ order: unknown }>(`/api/purchase-orders/${id}/cancel`, { method: "POST" }, token),

  // Agenda
  bays: (token: string) => request<{ bays: unknown[] }>("/api/agenda/bays", {}, token),

  createBay: (payload: Record<string, unknown>, token: string) =>
    request<{ bay: unknown }>("/api/agenda/bays", { method: "POST", body: JSON.stringify(payload) }, token),

  updateBay: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ bay: unknown }>(`/api/agenda/bays/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveBay: (id: string, token: string) => request<void>(`/api/agenda/bays/${id}`, { method: "DELETE" }, token),

  appointments: (
    token: string,
    params: { from?: string; to?: string; mechanicId?: string; driverId?: string; bayId?: string; status?: string; type?: string } = {}
  ) => request<{ appointments: unknown[] }>(`/api/agenda/appointments${toQuery(params)}`, {}, token),

  myPickupsToday: (token: string) => request<{ appointments: unknown[] }>("/api/agenda/appointments/my-pickups-today", {}, token),

  // Planilha de agendamento dos motoristas — scope "own" quando o usuário só pode ver os dele.
  driverSchedule: (token: string, params: { from?: string; to?: string; driverId?: string } = {}) =>
    request<{ appointments: unknown[]; scope: "all" | "own" }>(`/api/agenda/appointments/driver-schedule${toQuery(params)}`, {}, token),

  createAppointment: (payload: Record<string, unknown>, token: string) =>
    request<{ appointment: unknown }>("/api/agenda/appointments", { method: "POST", body: JSON.stringify(payload) }, token),

  updateAppointment: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ appointment: unknown }>(`/api/agenda/appointments/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  deleteAppointment: (id: string, token: string) =>
    request<void>(`/api/agenda/appointments/${id}`, { method: "DELETE" }, token),

  setAppointmentStatus: (id: string, status: string, token: string) =>
    request<{ appointment: unknown }>(`/api/agenda/appointments/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }, token),

  mechanicWorkload: (token: string, params: { from?: string; to?: string } = {}) =>
    request<{ workload: unknown[] }>(`/api/agenda/appointments/workload${toQuery(params)}`, {}, token),

  bayOccupancy: (token: string, params: { from?: string; to?: string } = {}) =>
    request<{ occupancy: unknown[] }>(`/api/agenda/appointments/bay-occupancy${toQuery(params)}`, {}, token),

  // PDV / Balcão
  counterSales: (token: string, params: { status?: string; page?: number; pageSize?: number } = {}) =>
    request<{ items: unknown[]; pagination: Pagination }>(`/api/counter-sales${toQuery(params)}`, {}, token),

  createCounterSale: (payload: Record<string, unknown>, token: string) =>
    request<{ sale: unknown }>("/api/counter-sales", { method: "POST", body: JSON.stringify(payload) }, token),

  cancelCounterSale: (id: string, token: string) =>
    request<{ sale: unknown }>(`/api/counter-sales/${id}/cancel`, { method: "POST" }, token),

  // Relatórios
  dashboardReport: (token: string, params: { from?: string; to?: string } = {}) =>
    request<{ report: unknown }>(`/api/reports/dashboard${toQuery(params)}`, {}, token),

  // Garantias
  expiringWarranties: (token: string, withinDays = 30) =>
    request<{ parts: unknown[] }>(`/api/warranties/expiring${toQuery({ withinDays })}`, {}, token),

  setPartWarranty: (orderId: string, partId: string, payload: { months: number; startAt?: string }, token: string) =>
    request<{ part: unknown }>(
      `/api/service-orders/${orderId}/parts/${partId}/warranty`,
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),

  // Histórico de veículo
  vehicleHistory: (id: string, token: string) => request<{ history: unknown }>(`/api/vehicles/${id}/history`, {}, token),

  revisionAlerts: (token: string) => request<{ alerts: unknown[] }>("/api/vehicles/revision-alerts", {}, token),

  // Comissões
  commissions: (token: string, params: { mechanicId?: string; status?: string; page?: number; pageSize?: number } = {}) =>
    request<{ items: unknown[]; pagination: Pagination }>(`/api/commissions${toQuery(params)}`, {}, token),

  generateCommissions: (payload: { from: string; to: string }, token: string) =>
    request<{ created: unknown[] }>("/api/commissions/generate", { method: "POST", body: JSON.stringify(payload) }, token),

  createManualCommission: (
    payload: { mechanicId: string; serviceOrderId: string; rate: number; basisType: "APPROVAL_LABOR" | "ORDER_TOTAL"; approvalId?: string },
    token: string
  ) => request<{ commission: unknown }>("/api/commissions", { method: "POST", body: JSON.stringify(payload) }, token),

  payCommission: (id: string, payload: { bankAccountId?: string }, token: string) =>
    request<{ commission: unknown }>(`/api/commissions/${id}/pay`, { method: "POST", body: JSON.stringify(payload) }, token),

  cancelCommission: (id: string, token: string) =>
    request<{ commission: unknown }>(`/api/commissions/${id}/cancel`, { method: "POST" }, token),

  // Lojas
  stores: (token: string) => request<{ stores: unknown[] }>("/api/stores", {}, token),

  createStore: (payload: Record<string, unknown>, token: string) =>
    request<{ store: unknown }>("/api/stores", { method: "POST", body: JSON.stringify(payload) }, token),

  updateStore: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ store: unknown }>(`/api/stores/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveStore: (id: string, token: string) => request<void>(`/api/stores/${id}`, { method: "DELETE" }, token),

  // Processo da OS (Fase 1) — consultor/orçamentista/técnico, prioridade, previsão,
  // setor, seguro/sinistro.
  updateServiceOrderProcess: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ order: unknown }>(`/api/service-orders/${id}/process`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  updateVehicle: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ vehicle: unknown }>(`/api/vehicles/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  // Seguradoras
  insuranceCompanies: (token: string, params: { q?: string; accredited?: string; page?: number; pageSize?: number } = {}) =>
    request<{ items: unknown[]; pagination: Pagination }>(`/api/insurance-companies${toQuery(params)}`, {}, token),

  insuranceCompany: (id: string, token: string) => request<{ company: unknown }>(`/api/insurance-companies/${id}`, {}, token),

  createInsuranceCompany: (payload: Record<string, unknown>, token: string) =>
    request<{ company: unknown }>("/api/insurance-companies", { method: "POST", body: JSON.stringify(payload) }, token),

  updateInsuranceCompany: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ company: unknown }>(`/api/insurance-companies/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveInsuranceCompany: (id: string, token: string) =>
    request<void>(`/api/insurance-companies/${id}`, { method: "DELETE" }, token),

  // Setores
  sectors: (token: string) => request<{ sectors: unknown[] }>("/api/sectors", {}, token),

  createSector: (payload: Record<string, unknown>, token: string) =>
    request<{ sector: unknown }>("/api/sectors", { method: "POST", body: JSON.stringify(payload) }, token),

  archiveSector: (id: string, token: string) => request<void>(`/api/sectors/${id}`, { method: "DELETE" }, token),

  // Catálogo de serviços
  serviceCatalog: (token: string, params: { q?: string; page?: number; pageSize?: number } = {}) =>
    request<{ items: unknown[]; pagination: Pagination }>(`/api/service-catalog${toQuery(params)}`, {}, token),

  createServiceCatalogItem: (payload: Record<string, unknown>, token: string) =>
    request<{ item: unknown }>("/api/service-catalog", { method: "POST", body: JSON.stringify(payload) }, token),

  updateServiceCatalogItem: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ item: unknown }>(`/api/service-catalog/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveServiceCatalogItem: (id: string, token: string) =>
    request<void>(`/api/service-catalog/${id}`, { method: "DELETE" }, token),

  // Orçamento formal (Estimate)
  estimates: (token: string, params: { serviceOrderId?: string; status?: string; insuranceCompanyId?: string } = {}) =>
    request<{ estimates: unknown[] }>(`/api/estimates${toQuery(params)}`, {}, token),

  estimate: (id: string, token: string) => request<{ estimate: unknown }>(`/api/estimates/${id}`, {}, token),

  createEstimate: (payload: Record<string, unknown>, token: string) =>
    request<{ estimate: unknown }>("/api/estimates", { method: "POST", body: JSON.stringify(payload) }, token),

  updateEstimate: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ estimate: unknown }>(`/api/estimates/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  setEstimateStatus: (id: string, status: string, token: string) =>
    request<{ estimate: unknown }>(`/api/estimates/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }, token),

  addEstimateItem: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ estimate: unknown }>(`/api/estimates/${id}/items`, { method: "POST", body: JSON.stringify(payload) }, token),

  removeEstimateItem: (id: string, itemId: string, token: string) =>
    request<{ estimate: unknown }>(`/api/estimates/${id}/items/${itemId}`, { method: "DELETE" }, token),

  // Vistorias
  inspections: (token: string, params: { status?: string; insuranceCompanyId?: string; inspectorId?: string; from?: string; to?: string } = {}) =>
    request<{ inspections: unknown[] }>(`/api/inspections${toQuery(params)}`, {}, token),

  inspectionsToSchedule: (token: string) => request<{ orders: unknown[] }>("/api/inspections/to-schedule", {}, token),

  regularizationList: (token: string) => request<{ items: unknown[] }>("/api/inspections/regularization", {}, token),

  inspection: (id: string, token: string) => request<{ inspection: unknown }>(`/api/inspections/${id}`, {}, token),

  createInspection: (payload: Record<string, unknown>, token: string) =>
    request<{ inspection: unknown }>("/api/inspections", { method: "POST", body: JSON.stringify(payload) }, token),

  updateInspection: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ inspection: unknown }>(`/api/inspections/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  createInspectionIssue: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ inspection: unknown }>(`/api/inspections/${id}/issues`, { method: "POST", body: JSON.stringify(payload) }, token),

  updateInspectionIssue: (id: string, issueId: string, payload: Record<string, unknown>, token: string) =>
    request<{ issue: unknown }>(`/api/inspections/${id}/issues/${issueId}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  // Apontamento de horas
  timeEntries: (token: string, params: { employeeId?: string; serviceOrderId?: string; status?: string } = {}) =>
    request<{ entries: unknown[] }>(`/api/time-entries${toQuery(params)}`, {}, token),

  startTimeEntry: (payload: Record<string, unknown>, token: string) =>
    request<{ entry: unknown }>("/api/time-entries", { method: "POST", body: JSON.stringify(payload) }, token),

  pauseTimeEntry: (id: string, token: string) => request<{ entry: unknown }>(`/api/time-entries/${id}/pause`, { method: "PATCH" }, token),

  resumeTimeEntry: (id: string, token: string) => request<{ entry: unknown }>(`/api/time-entries/${id}/resume`, { method: "PATCH" }, token),

  finishTimeEntry: (id: string, token: string) => request<{ entry: unknown }>(`/api/time-entries/${id}/finish`, { method: "PATCH" }, token),

  capacityPanel: (token: string) => request<unknown>("/api/time-entries/capacity", {}, token),

  // Auditoria
  auditLogs: (token: string, params: { entity?: string; entityId?: string; userId?: string } = {}) =>
    request<{ logs: unknown[] }>(`/api/audit-logs${toQuery(params)}`, {}, token),

  // Central de alertas
  alerts: (token: string) => request<{ notifications: unknown[] }>("/api/alerts", {}, token),

  markAlertRead: (id: string, token: string) => request<{ notification: unknown }>(`/api/alerts/${id}/read`, { method: "PATCH" }, token),

  // Documentos padronizados
  documentTemplates: (token: string) => request<{ templates: unknown[] }>("/api/document-templates", {}, token),

  renderDocument: (key: string, serviceOrderId: string, token: string) =>
    request<{ document: { name: string; html: string } }>(`/api/document-templates/${key}/render/${serviceOrderId}`, {}, token),

  // Busca global
  globalSearch: (q: string, token: string) =>
    request<{
      orders: unknown[];
      estimates: unknown[];
      users: unknown[];
      vehicles: unknown[];
      suppliers: unknown[];
      parts: unknown[];
      trucks: unknown[];
      insuranceCompanies: unknown[];
    }>(`/api/search${toQuery({ q })}`, {}, token),

  searchAssist: (
    q: string,
    token: string,
    currentPath?: string,
    history?: { role: "user" | "assistant"; content: string }[]
  ) =>
    request<{
      message: string;
      steps: string[] | null;
      suggestedQuery: string | null;
      actions: { path: string; label: string }[];
    }>("/api/search/assist", { method: "POST", body: JSON.stringify({ q, currentPath, history }) }, token),

  // Botão de microfone da busca/chat de ajuda — grava um áudio curto no navegador e
  // transcreve aqui antes de mandar como uma pergunta normal.
  transcribeAudio: (audio: Blob, token: string) => {
    const form = new FormData();
    form.append("audio", audio, "gravacao.webm");
    return request<{ text: string }>("/api/search/transcribe", { method: "POST", body: form }, token);
  },

  // Caminhões
  trucks: (token: string) => request<{ trucks: unknown[] }>("/api/trucks", {}, token),

  trucksAssignedToMe: (token: string) => request<{ trucks: unknown[] }>("/api/trucks/assigned-to-me", {}, token),

  truck: (id: string, token: string) => request<{ truck: unknown }>(`/api/trucks/${id}`, {}, token),

  createTruck: (payload: Record<string, unknown>, token: string) =>
    request<{ truck: unknown }>("/api/trucks", { method: "POST", body: JSON.stringify(payload) }, token),

  updateTruck: (id: string, payload: Record<string, unknown>, token: string) =>
    request<{ truck: unknown }>(`/api/trucks/${id}`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  archiveTruck: (id: string, token: string) => request<void>(`/api/trucks/${id}`, { method: "DELETE" }, token),

  truckTrips: (truckId: string, token: string) => request<{ trips: unknown[] }>(`/api/trucks/${truckId}/trips`, {}, token),

  truckMovements: (token: string, params: { q?: string; page?: number; pageSize?: number } = {}) =>
    request<{ trips: unknown[]; pagination: Pagination }>(`/api/trucks/movements${toQuery(params)}`, {}, token),

  startTruckTrip: (
    truckId: string,
    payload: { startKm: number; startFuelLevel: string; startCondition?: string; photo?: File | null; appointmentId?: string; previousKm?: number },
    token: string
  ) => {
    const form = new FormData();
    form.append("startKm", String(payload.startKm));
    form.append("startFuelLevel", payload.startFuelLevel);
    if (payload.startCondition) form.append("startCondition", payload.startCondition);
    if (payload.photo) form.append("photo", payload.photo);
    if (payload.appointmentId) form.append("appointmentId", payload.appointmentId);
    if (payload.previousKm != null) form.append("previousKm", String(payload.previousKm));
    // warning: km menor que a da última pilotagem — inicia mesmo assim, só avisa.
    return request<{ trip: unknown; warning?: string | null }>(`/api/trucks/${truckId}/trips/start`, { method: "POST", body: form }, token);
  },

  finishTruckTrip: (
    truckId: string,
    tripId: string,
    payload: { endKm: number; endFuelLevel: string; endCondition?: string; notes?: string; photo: File; startKm?: number },
    token: string
  ) => {
    const form = new FormData();
    form.append("endKm", String(payload.endKm));
    form.append("endFuelLevel", payload.endFuelLevel);
    if (payload.endCondition) form.append("endCondition", payload.endCondition);
    if (payload.notes) form.append("notes", payload.notes);
    if (payload.startKm != null) form.append("startKm", String(payload.startKm));
    form.append("photo", payload.photo);
    return request<{ trip: unknown }>(`/api/trucks/${truckId}/trips/${tripId}/finish`, { method: "PATCH", body: form }, token);
  },

  recognizeTruckPanel: (photo: File, token: string) => {
    const form = new FormData();
    form.append("photo", photo);
    return request<{ recognized: unknown }>("/api/trucks/recognize-panel", { method: "POST", body: form }, token);
  },

  recognizeFuelPump: (photo: File, token: string) => {
    const form = new FormData();
    form.append("photo", photo);
    return request<{ recognized: unknown }>("/api/trucks/recognize-pump", { method: "POST", body: form }, token);
  },

  truckRefuelings: (truckId: string, token: string) => request<{ refuelings: unknown[] }>(`/api/trucks/${truckId}/refuelings`, {}, token),

  allTruckRefuelings: (token: string, params: { q?: string; page?: number; pageSize?: number } = {}) =>
    request<{ refuelings: unknown[]; pagination: Pagination }>(`/api/trucks/refuelings${toQuery(params)}`, {}, token),

  // Relatório de abastecimentos do período (datas AAAA-MM-DD) — só admin.
  truckRefuelingReport: (token: string, params: { from: string; to: string; truckId?: string }) =>
    request<{ report: unknown }>(`/api/trucks/refuelings/report${toQuery(params)}`, {}, token),

  createTruckRefueling: (
    truckId: string,
    payload: { currentKm: number; liters: number; amountPaid: number; pricePerLiter?: number; notes?: string; photo: File; panelPhoto?: File | null },
    token: string
  ) => {
    const form = new FormData();
    form.append("currentKm", String(payload.currentKm));
    form.append("liters", String(payload.liters));
    form.append("amountPaid", String(payload.amountPaid));
    if (payload.pricePerLiter != null) form.append("pricePerLiter", String(payload.pricePerLiter));
    if (payload.notes) form.append("notes", payload.notes);
    form.append("photo", payload.photo);
    if (payload.panelPhoto) form.append("panelPhoto", payload.panelPhoto);
    return request<{ refueling: unknown }>(`/api/trucks/${truckId}/refuelings`, { method: "POST", body: form }, token);
  },

  // Novo projeto sem solicitação
  recognizeVehiclePhoto: (photo: File, token: string) => {
    const form = new FormData();
    form.append("photo", photo);
    return request<{ recognized: unknown }>("/api/vehicles/recognize", { method: "POST", body: form }, token);
  },

  quickCreateClient: (payload: Record<string, unknown>, token: string) =>
    // generatedPassword é null quando o cliente foi cadastrado sem e-mail (sem acesso ao portal).
    request<{ client: unknown; userId: string; generatedPassword: string | null }>(
      "/api/clients/quick-create",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  vehicles: (token: string, params: { ownerId?: string } = {}) =>
    request<{ vehicles: unknown[] }>(`/api/vehicles${toQuery(params)}`, {}, token),

  // Veículo que já passou pela oficina (placa normalizada) + dono, cliente e último projeto.
  vehicleByPlate: (plate: string, token: string) =>
    request<{ vehicle: ExistingVehicle | null; lastOrder?: { id: string; code: string; status: string; createdAt: string; archivedAt: string | null } | null }>(
      `/api/vehicles/by-plate/${encodeURIComponent(plate)}`,
      {},
      token
    ),

  lookupPlate: (plate: string, token: string) =>
    request<{ status: string; result: unknown }>(`/api/vehicles/plate/${encodeURIComponent(plate)}`, {}, token),

  createVehicle: (payload: Record<string, unknown>, token: string) =>
    request<{ vehicle: unknown }>("/api/vehicles", { method: "POST", body: JSON.stringify(payload) }, token),

  // Seguradoras ativas para o form do projeto (sem exigir a permissão do módulo de seguradoras).
  insuranceOptions: (token: string) =>
    request<{ companies: { id: string; legalName: string; tradeName: string | null }[] }>("/api/service-orders/insurance-options", {}, token),

  // Dados do cliente editados de dentro do projeto (usuário dono + cadastro de cliente).
  updateOrderClient: (orderId: string, payload: Record<string, unknown>, token: string) =>
    request<{ owner: VehicleOwner }>(`/api/service-orders/${orderId}/client`, { method: "PATCH", body: JSON.stringify(payload) }, token),

  createServiceOrder: (payload: Record<string, unknown>, token: string) =>
    request<{ order: unknown }>("/api/service-orders", { method: "POST", body: JSON.stringify(payload) }, token),

  uploadDamagePhotos: (orderId: string, photos: File[], token: string) => {
    const form = new FormData();
    photos.forEach((photo) => form.append("photos", photo));
    return request<{ media: unknown[] }>(`/api/service-orders/${orderId}/damage-photos`, { method: "POST", body: form }, token);
  },
};

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

function toQuery(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export { API_URL };

/** Veículo já cadastrado, achado pela placa no novo projeto. */
export interface ExistingVehicle {
  id: string;
  brand: string;
  model: string;
  year: number | null;
  plate: string | null;
  color: string | null;
  mileage: number;
  owner: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    client: { id: string; name: string; phone: string | null } | null;
  };
}
