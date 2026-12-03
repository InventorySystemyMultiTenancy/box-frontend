"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ExternalLink, Sparkles, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { EMPTY_INSURANCE, InsuranceFields, insurancePayload, type InsuranceValue } from "@/components/dashboard/InsuranceFields";
import { SignaturePad, SignaturePadHandle } from "@/components/ui/signature-pad";
import { CameraOrGalleryPicker } from "@/components/ui/camera-or-gallery-picker";
import { prepareImageForAi, UnsupportedImageError } from "@/lib/image-compress";
import { MAX_DAMAGE_PHOTOS, MAX_DAMAGE_VIDEOS, shareFilesToGallery, splitOversizedVideos, uploadDamageMediaInBatches } from "@/lib/damage-photos";
import { useAuth } from "@/lib/auth-context";
import { clearDraft, clearDraftText, loadDraftFiles, loadDraftText, saveDraftFiles, saveDraftText } from "@/lib/project-draft";
import { api, ApiError, type ExistingVehicle } from "@/lib/api";
import type { Client, PlateLookupResult, RecognizedVehicleData, ServiceOrderPriority, Vehicle } from "@/lib/types";
import { PRIORITY_LABELS, SERVICE_ORDER_PRIORITIES } from "@/lib/types";

const EMPTY_NEW_CLIENT = { name: "", phone: "", email: "" };
// color/version/fuelType/chassi só são preenchidos pela consulta de placa (vão no cadastro).
const EMPTY_NEW_VEHICLE = { brand: "", model: "", year: "", plate: "", mileage: "0", color: "", version: "", fuelType: "", chassi: "" };

// Placa antiga (ABC1234) ou Mercosul (ABC1D23), já sem traço/espaço.
const PLATE_PATTERN = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;

function plateLookupSummary(r: PlateLookupResult) {
  return [
    [r.brand, r.model, r.version].filter(Boolean).join(" "),
    r.year || r.modelYear ? `${r.year ?? "?"}/${r.modelYear ?? "?"}` : null,
    r.color,
    r.fuelType,
    r.city && r.state ? `${r.city}/${r.state}` : r.state,
  ]
    .filter(Boolean)
    .join(" · ");
}
// Enquanto não há integração com a Localiza: as fotos de avaria ficam salvas no aparelho e
// o botão abaixo do campo abre o acompanhamento de carros do portal para anexá-las lá.
const LOCALIZA_TRACKING_URL = "https://fornecedor.localiza.com/portal/#/operacional/acompanhamento-carros";

/** Baixa as fotos para o dispositivo (pasta de downloads / galeria, conforme o aparelho). */
// Um download por vez, com intervalo: vários (ou um vídeo grande) ao mesmo tempo pesavam na
// memória do celular junto com a câmera aberta.
function saveFilesToDevice(files: File[], prefix: string, startIndex: number) {
  files.forEach((file, i) => {
    setTimeout(() => {
      const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : ".jpg";
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${prefix}-${startIndex + i + 1}${ext}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, i * 700);
  });
}

export function NewProjectDialog({ trigger, onCreated }: { trigger: React.ReactNode; onCreated: (orderId: string) => void }) {
  const { token, user } = useAuth();
  const userId = user?.id;
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  const [clientMode, setClientMode] = useState<"existing" | "new">("existing");
  const [clientSearch, setClientSearch] = useState("");
  const [selectedClientId, setSelectedClientId] = useState("");
  const [newClient, setNewClient] = useState(EMPTY_NEW_CLIENT);

  const [vehicleMode, setVehicleMode] = useState<"existing" | "new">("new");
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [vehicleSearch, setVehicleSearch] = useState("");
  const [newVehicle, setNewVehicle] = useState(EMPTY_NEW_VEHICLE);

  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<RecognizedVehicleData | null>(null);
  const [includeAiProblems, setIncludeAiProblems] = useState(true);
  const [plateResult, setPlateResult] = useState<PlateLookupResult | null>(null);
  // Veículo que já passou pela oficina (achado pela placa da foto ou digitada) — o projeto
  // novo é aberto nele, com o cliente dele, sem cadastrar nada de novo.
  const [existing, setExisting] = useState<{
    vehicle: ExistingVehicle;
    lastOrder: { code: string; status: string; createdAt: string; archivedAt: string | null } | null;
  } | null>(null);

  // Guincho: form bem mais simples (cliente + marca e modelo); o projeto vai também para a
  // aba "Guinchos" e aparece em laranja nos projetos. Segue o fluxo normal de etapas.
  const [isTow, setIsTow] = useState(false);
  const [priority, setPriority] = useState<ServiceOrderPriority>("NORMAL");
  // SS (solicitação de serviço) — opcional, letras e números.
  const [ssNumber, setSsNumber] = useState("");
  const [insurance, setInsurance] = useState<InsuranceValue>(EMPTY_INSURANCE);
  const [damagePhotos, setDamagePhotos] = useState<File[]>([]);
  // Vídeos do checklist de entrada (até 5) — enviados e salvos no aparelho como as fotos.
  const [damageVideos, setDamageVideos] = useState<File[]>([]);
  const checkinSignatureRef = useRef<SignaturePadHandle>(null);
  const [signatureImage, setSignatureImage] = useState<string | null>(null);
  // Remonta o quadro de assinatura ao descartar o rascunho (ele guarda o desenho por dentro).
  const [signatureKey, setSignatureKey] = useState(0);

  // Rascunho: o que foi preenchido continua salvo (neste aparelho) até criar o projeto ou
  // descartar — mesmo fechando o form, trocando de aba ou o celular desligando.
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftRestoredAt, setDraftRestoredAt] = useState<number | null>(null);
  const draftText = {
    clientMode,
    clientSearch,
    selectedClientId,
    newClient,
    vehicleMode,
    selectedVehicleId,
    vehicleSearch,
    newVehicle,
    aiResult,
    includeAiProblems,
    plateResult,
    existing,
    isTow,
    priority,
    ssNumber,
    insurance,
    signatureImage,
  };
  type DraftText = typeof draftText;
  const draftJson = JSON.stringify(draftText);
  // Form vazio (valores iniciais) não conta como rascunho.
  const [emptyDraftJson] = useState(draftJson);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    loadDraftFiles(userId).then((files) => {
      if (cancelled) return;
      const saved = loadDraftText<DraftText>(userId);
      const text = saved && JSON.stringify({ ...saved, savedAt: undefined }) !== emptyDraftJson ? saved : null;
      if (text) {
        setClientMode(text.clientMode ?? "existing");
        setClientSearch(text.clientSearch ?? "");
        setSelectedClientId(text.selectedClientId ?? "");
        setNewClient({ ...EMPTY_NEW_CLIENT, ...text.newClient });
        setVehicleMode(text.vehicleMode ?? "new");
        setSelectedVehicleId(text.selectedVehicleId ?? "");
        setVehicleSearch(text.vehicleSearch ?? "");
        setNewVehicle({ ...EMPTY_NEW_VEHICLE, ...text.newVehicle });
        setAiResult(text.aiResult ?? null);
        setIncludeAiProblems(text.includeAiProblems ?? true);
        setPlateResult(text.plateResult ?? null);
        setExisting(text.existing ?? null);
        setIsTow(text.isTow ?? false);
        setPriority(text.priority ?? "NORMAL");
        setSsNumber(text.ssNumber ?? "");
        setInsurance({ ...EMPTY_INSURANCE, ...text.insurance });
        setSignatureImage(text.signatureImage ?? null);
        setSignatureKey((k) => k + 1);
      }
      if (files) {
        setDamagePhotos(files.photos ?? []);
        setDamageVideos(files.videos ?? []);
      }
      if (text || files) setDraftRestoredAt(text?.savedAt ?? Date.now());
      setDraftLoaded(true);
    });
    return () => {
      cancelled = true;
    };
    // emptyDraftJson é fixo (estado inicial).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    if (!userId || !draftLoaded) return;
    if (draftJson === emptyDraftJson) clearDraftText(userId);
    else saveDraftText(userId, JSON.parse(draftJson));
  }, [userId, draftLoaded, draftJson, emptyDraftJson]);

  useEffect(() => {
    if (!userId || !draftLoaded) return;
    saveDraftFiles(userId, { photos: damagePhotos, videos: damageVideos });
  }, [userId, draftLoaded, damagePhotos, damageVideos]);

  const { data: clients } = useQuery({
    queryKey: ["clients-with-login", clientSearch],
    queryFn: async () => ((await api.clients(token!, { q: clientSearch, pageSize: 200 })).items as Client[]).filter((c) => c.userId),
    enabled: !!token && open && clientMode === "existing",
  });

  const selectedClient = clients?.find((c) => c.id === selectedClientId);

  const { data: clientVehicles } = useQuery({
    queryKey: ["vehicles-for-owner", selectedClient?.userId],
    queryFn: async () => (await api.vehicles(token!, { ownerId: selectedClient!.userId! })).vehicles as Vehicle[],
    enabled: !!token && !!selectedClient?.userId && vehicleMode === "existing",
  });
  // Cliente com vários carros: filtra por placa (ignorando traço/espaço) ou marca/modelo/ano.
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const vehicleTerm = normalize(vehicleSearch.trim());
  const vehicleTermPlate = vehicleTerm.replace(/[^a-z0-9]/g, "");
  const filteredVehicles = (clientVehicles ?? []).filter((v) => {
    if (!vehicleTerm) return true;
    const plate = normalize(v.plate ?? "").replace(/[^a-z0-9]/g, "");
    return (
      (vehicleTermPlate.length > 0 && plate.includes(vehicleTermPlate)) ||
      normalize([v.brand, v.model, v.version, v.year, v.color].filter(Boolean).join(" ")).includes(vehicleTerm)
    );
  });

  function resetAll() {
    setClientMode("existing");
    setClientSearch("");
    setSelectedClientId("");
    setNewClient(EMPTY_NEW_CLIENT);
    setVehicleMode("new");
    setSelectedVehicleId("");
    setVehicleSearch("");
    setNewVehicle(EMPTY_NEW_VEHICLE);
    setAiResult(null);
    setIncludeAiProblems(true);
    setPlateResult(null);
    setExisting(null);
    setIsTow(false);
    setPriority("NORMAL");
    setSsNumber("");
    setInsurance(EMPTY_INSURANCE);
    setDamagePhotos([]);
    setDamageVideos([]);
    setSignatureImage(null);
    setSignatureKey((k) => k + 1);
    setDraftRestoredAt(null);
    if (userId) void clearDraft(userId);
  }

  // Fechar o form NÃO apaga o que foi preenchido — fica como rascunho.
  function handleOpenChange(next: boolean) {
    setOpen(next);
  }

  function discardDraft() {
    if (!window.confirm("Descartar tudo o que foi preenchido neste novo projeto?")) return;
    resetAll();
    toast.success("Rascunho descartado.");
  }

  async function handleAiPhoto(file: File | null) {
    if (!file || !token) return;
    setAiBusy(true);
    try {
      // Mesmo cuidado da nota fiscal: JPEG e tamanho razoável (HEIC/foto enorme falhavam).
      const { recognized } = await api.recognizeVehiclePhoto(await prepareImageForAi(file), token);
      const data = recognized as RecognizedVehicleData;
      setAiResult(data);
      setVehicleMode("new");
      setNewVehicle((prev) => ({
        ...prev,
        brand: data.brand ?? prev.brand,
        model: data.model ?? prev.model,
        year: data.year ? String(data.year) : prev.year,
        plate: data.plate ?? prev.plate,
        color: data.color ?? prev.color,
      }));
      // Placa lida na foto já é consultada no backend — marca/modelo/ano acima vêm de lá.
      // Se a consulta não funcionou (sem token, não achou, erro), segue só com a IA, sem aviso.
      if (data.plateLookup) applyPlateLookup(data.plateLookup);
      // Já passou pela oficina? Puxa o veículo e o cliente dele.
      if (data.plate) await checkExistingVehicle(data.plate);
      if (data.visibleProblems.length === 0) {
        toast.info("Veículo identificado — nenhum problema visível encontrado na foto.");
      } else {
        toast.success(`Veículo identificado — ${data.visibleProblems.length} problema(s) visível(is) encontrado(s).`);
      }
    } catch (err) {
      toast.error(err instanceof ApiError || err instanceof UnsupportedImageError ? err.message : "Não foi possível analisar a foto.");
    } finally {
      setAiBusy(false);
    }
  }

  function applyPlateLookup(result: PlateLookupResult) {
    setPlateResult(result);
    setNewVehicle((prev) => ({
      ...prev,
      plate: result.plate,
      brand: result.brand ?? prev.brand,
      model: result.model ?? prev.model,
      year: result.modelYear ?? result.year ? String(result.modelYear ?? result.year) : prev.year,
      color: result.color ?? prev.color,
      version: result.version ?? prev.version,
      fuelType: result.fuelType ?? prev.fuelType,
      chassi: result.chassi ?? prev.chassi,
    }));
  }

  /**
   * Procura o veículo pela placa entre os já atendidos. Achou: avisa "Veículo já cadastrado!"
   * e pré-seleciona o cliente e o veículo dele. Devolve true se achou.
   */
  async function checkExistingVehicle(rawPlate: string) {
    const plate = rawPlate.replace(/[^a-z0-9]/gi, "").toUpperCase();
    if (!token || !PLATE_PATTERN.test(plate)) return false;
    if (existing && existing.vehicle.plate?.replace(/[^a-z0-9]/gi, "").toUpperCase() === plate) return true;
    try {
      const { vehicle, lastOrder } = await api.vehicleByPlate(plate, token);
      if (!vehicle) return false;
      setExisting({ vehicle, lastOrder: lastOrder ?? null });
      const client = vehicle.owner.client;
      if (client) {
        setClientMode("existing");
        setClientSearch(client.name);
        setSelectedClientId(client.id);
      }
      setVehicleMode("existing");
      setSelectedVehicleId(vehicle.id);
      toast.success(`Veículo já cadastrado! ${vehicle.brand} ${vehicle.model} de ${vehicle.owner.name}.`);
      return true;
    } catch {
      return false;
    }
  }

  function clearExistingVehicle() {
    setExisting(null);
    setClientMode("existing");
    setSelectedClientId("");
    setClientSearch("");
    setVehicleMode("new");
    setSelectedVehicleId("");
  }

  // Placa digitada à mão: ao sair do campo, primeiro vê se o veículo já foi atendido; senão,
  // consulta a placa (silenciosa — sem configuração, sem achar ou com erro, segue como está).
  async function handlePlateBlur() {
    const plate = newVehicle.plate.replace(/[^a-z0-9]/gi, "").toUpperCase();
    if (!token || !PLATE_PATTERN.test(plate)) return;
    if (await checkExistingVehicle(plate)) return;
    if (plateResult?.plate === plate) return;
    try {
      const { status, result } = await api.lookupPlate(plate, token);
      if (status === "FOUND" && result) applyPlateLookup(result as PlateLookupResult);
    } catch {
      // Sem aviso: a consulta de placa é só um complemento.
    }
  }

  async function handleCreate() {
    if (!token) return;
    const insuranceCheck = insurancePayload(insurance);
    if ("error" in insuranceCheck) {
      toast.error(String(insuranceCheck.error));
      return;
    }
    if (existing && !isTow) return createProject(existing.vehicle.id);
    if (clientMode === "existing" && !selectedClientId) {
      toast.error("Selecione um cliente.");
      return;
    }
    if (clientMode === "new" && !newClient.name.trim()) {
      toast.error("Informe o nome do novo cliente.");
      return;
    }
    if (!isTow && vehicleMode === "existing" && !selectedVehicleId) {
      toast.error("Selecione um veículo.");
      return;
    }
    if ((isTow || vehicleMode === "new") && (!newVehicle.brand.trim() || !newVehicle.model.trim())) {
      toast.error("Informe marca e modelo do veículo.");
      return;
    }

    setCreating(true);
    try {
      let ownerId: string;
      if (clientMode === "existing") {
        ownerId = selectedClient!.userId!;
      } else {
        // E-mail e telefone são opcionais — sem e-mail, o cliente fica sem acesso ao portal.
        const { userId, generatedPassword } = await api.quickCreateClient(
          { name: newClient.name.trim(), phone: newClient.phone.trim() || undefined, email: newClient.email.trim() || undefined },
          token
        );
        ownerId = userId;
        if (generatedPassword) toast.success(`Cliente cadastrado — senha gerada: ${generatedPassword}`, { duration: 15000 });
        else toast.success("Cliente cadastrado sem e-mail (sem acesso ao portal do cliente).");
      }

      let vehicleId: string;
      if (isTow) {
        // Guincho: só marca e modelo (sem placa, ano e km).
        const { vehicle } = await api.createVehicle({ brand: newVehicle.brand.trim(), model: newVehicle.model.trim(), ownerId }, token);
        vehicleId = (vehicle as Vehicle).id;
      } else if (vehicleMode === "existing") {
        vehicleId = selectedVehicleId;
      } else {
        const { vehicle } = await api.createVehicle(
          {
            brand: newVehicle.brand,
            model: newVehicle.model,
            year: newVehicle.year ? Number(newVehicle.year) : null,
            plate: newVehicle.plate || undefined,
            mileage: Number(newVehicle.mileage) || 0,
            color: newVehicle.color || undefined,
            version: newVehicle.version || undefined,
            fuelType: newVehicle.fuelType || undefined,
            chassi: newVehicle.chassi || undefined,
            ownerId,
          },
          token
        );
        vehicleId = (vehicle as Vehicle).id;
      }

      await createProject(vehicleId, true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Não foi possível criar o projeto.");
      setCreating(false);
    }
  }

  /** Cria o projeto no veículo (novo ou já cadastrado) e envia checklist, assinatura e problemas da IA. */
  async function createProject(vehicleId: string, alreadyCreating = false) {
    if (!token) return;
    const insuranceData = insurancePayload(insurance);
    if ("error" in insuranceData) {
      toast.error(String(insuranceData.error));
      if (alreadyCreating) setCreating(false);
      return;
    }
    if (!alreadyCreating) setCreating(true);
    try {
      const { order } = await api.createServiceOrder(
        isTow ? { vehicleId, priority, isTow: true } : { vehicleId, priority, ssNumber: ssNumber.trim() || undefined, ...insuranceData },
        token
      );
      const orderId = (order as { id: string }).id;

      if (!isTow && (damagePhotos.length > 0 || damageVideos.length > 0)) {
        // Comprimidas e em lotes — projeto já foi criado, então falha nas fotos não trava
        // nada: dá para reenviar pelo quadro "Fotos do checklist de entrada" do projeto.
        const { failed } = await uploadDamageMediaInBatches(orderId, [...damagePhotos, ...damageVideos], token);
        if (failed > 0) {
          toast.error(`Projeto criado, mas ${failed} foto(s)/vídeo(s) de avaria não foram enviados — adicione pelo projeto, em "Checklist de entrada".`, { duration: 10000 });
        }
      }

      const signature = isTow ? null : await checkinSignatureRef.current?.toBlob();
      if (signature) {
        try {
          await api.uploadSignature(orderId, "CHECKIN", signature, token);
        } catch {
          toast.error("Projeto criado, mas não foi possível salvar a assinatura do cliente.");
        }
      }

      if (!isTow && includeAiProblems && aiResult && aiResult.visibleProblems.length > 0) {
        for (const problem of aiResult.visibleProblems) {
          try {
            await api.createProblem(
              orderId,
              {
                key: guessPartKey(problem.location ?? problem.description),
                name: problem.location ?? "Avaria identificada por IA",
                description: problem.description,
                files: [],
              },
              token
            );
          } catch {
            // Um problema individual falhar não deve travar a criação do projeto —
            // o veículo já foi cadastrado, staff pode registrar manualmente depois.
          }
        }
      }

      toast.success("Projeto criado.");
      setOpen(false);
      resetAll();
      onCreated(orderId);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Não foi possível criar o projeto.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Novo projeto</DialogTitle>
        </DialogHeader>

        {draftRestoredAt && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
            <span>
              Rascunho recuperado ({new Date(draftRestoredAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}) — continue de onde parou.
            </span>
            <button type="button" className="font-medium underline" onClick={discardDraft}>
              Começar do zero
            </button>
          </div>
        )}

        <div className="grid gap-5">
          {/* Guincho: deixa o form só com cliente, marca/modelo e prioridade. */}
          <section className="grid gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tipo de projeto</Label>
            <div className="inline-flex w-fit rounded-md border p-0.5 text-sm" role="radiogroup" aria-label="Tipo de projeto">
              <button
                type="button"
                role="radio"
                aria-checked={!isTow}
                className={`rounded px-3 py-1 ${!isTow ? "bg-primary text-primary-foreground" : ""}`}
                onClick={() => setIsTow(false)}
              >
                Projeto normal
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={isTow}
                className={`flex items-center gap-1.5 rounded px-3 py-1 ${isTow ? "bg-orange-500 text-white" : ""}`}
                onClick={() => {
                  setIsTow(true);
                  setExisting(null);
                  setVehicleMode("new");
                }}
              >
                <Truck className="size-4" />
                Guincho
              </button>
            </div>
            {isTow && (
              <p className="text-xs text-muted-foreground">
                Projeto de guincho: só cliente, marca e modelo. Ele aparece em laranja nos projetos e também na aba &quot;Guinchos&quot;.
              </p>
            )}
          </section>

          {existing && !isTow ? (
            <section className="grid gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm dark:border-emerald-800 dark:bg-emerald-950/40">
              <strong className="text-emerald-700 dark:text-emerald-300">Veículo já cadastrado!</strong>
              <div>
                {existing.vehicle.brand} {existing.vehicle.model} {existing.vehicle.year}
                {existing.vehicle.plate ? ` · ${existing.vehicle.plate}` : ""}
                {existing.vehicle.color ? ` · ${existing.vehicle.color}` : ""} · {existing.vehicle.mileage.toLocaleString("pt-BR")} km
              </div>
              <div className="text-muted-foreground">
                Cliente: {existing.vehicle.owner.client?.name ?? existing.vehicle.owner.name}
                {existing.vehicle.owner.client?.phone || existing.vehicle.owner.phone ? ` · ${existing.vehicle.owner.client?.phone ?? existing.vehicle.owner.phone}` : ""}
              </div>
              {existing.lastOrder && (
                <div className="text-muted-foreground">
                  Último projeto: {existing.lastOrder.code} ({new Date(existing.lastOrder.createdAt).toLocaleDateString("pt-BR")})
                  {!existing.lastOrder.archivedAt && !["FINISHED", "READY_FOR_PICKUP"].includes(existing.lastOrder.status) && (
                    <span className="block font-medium text-amber-700 dark:text-amber-300">Atenção: este veículo já tem um projeto em andamento.</span>
                  )}
                </div>
              )}
              <p className="text-xs text-muted-foreground">O novo projeto será aberto neste veículo, com este cliente. Para corrigir dados, use &quot;Editar veículo&quot; dentro do projeto.</p>
              <Button type="button" variant="outline" size="sm" className="w-fit" onClick={clearExistingVehicle}>
                Não é este veículo
              </Button>
            </section>
          ) : (
            <>
          {/* Cliente */}
          <section className="grid gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cliente</Label>
            <div className="inline-flex w-fit rounded-md border p-0.5 text-sm">
              <button type="button" className={`rounded px-3 py-1 ${clientMode === "existing" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setClientMode("existing")}>
                Cliente existente
              </button>
              <button type="button" className={`rounded px-3 py-1 ${clientMode === "new" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setClientMode("new")}>
                Novo cliente
              </button>
            </div>

            {clientMode === "existing" ? (
              <div className="grid gap-2">
                <Input placeholder="Buscar cliente por nome, telefone..." value={clientSearch} onChange={(e) => setClientSearch(e.target.value)} />
                {/* Lista com rolagem própria (a caixa de seleção não rolava dentro da janela, no celular). */}
                <div className="max-h-60 overflow-y-auto overscroll-contain rounded-md border p-1" role="listbox" aria-label="Clientes">
                  {(clients ?? []).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="option"
                      aria-selected={c.id === selectedClientId}
                      className={`w-full rounded px-2.5 py-2 text-left text-sm ${c.id === selectedClientId ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted"}`}
                      onClick={() => setSelectedClientId(c.id)}
                    >
                      {c.name} {c.phone ? <span className="text-muted-foreground">· {c.phone}</span> : null}
                    </button>
                  ))}
                  {clients && clients.length === 0 && (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">Nenhum cliente com acesso encontrado.</div>
                  )}
                  {!clients && <div className="px-2 py-1.5 text-xs text-muted-foreground">Carregando clientes...</div>}
                </div>
                {selectedClient && <span className="text-xs text-muted-foreground">Selecionado: <strong>{selectedClient.name}</strong></span>}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input placeholder="Nome *" value={newClient.name} onChange={(e) => setNewClient((p) => ({ ...p, name: e.target.value }))} />
                <Input placeholder="Telefone (opcional)" value={newClient.phone} onChange={(e) => setNewClient((p) => ({ ...p, phone: e.target.value }))} />
                <Input
                  className="sm:col-span-2"
                  placeholder="E-mail (opcional — para o cliente acessar o portal)"
                  type="email"
                  value={newClient.email}
                  onChange={(e) => setNewClient((p) => ({ ...p, email: e.target.value }))}
                />
              </div>
            )}
          </section>

          {/* Veículo */}
          <section className="grid gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Veículo</Label>
            {!isTow && (
            <div className="inline-flex w-fit rounded-md border p-0.5 text-sm">
              <button type="button" className={`rounded px-3 py-1 ${vehicleMode === "new" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setVehicleMode("new")}>
                Novo veículo
              </button>
              <button
                type="button"
                className={`rounded px-3 py-1 ${vehicleMode === "existing" ? "bg-primary text-primary-foreground" : ""}`}
                disabled={clientMode === "new"}
                onClick={() => setVehicleMode("existing")}
              >
                Veículo já cadastrado
              </button>
            </div>
            )}

            {isTow ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input placeholder="Marca *" value={newVehicle.brand} onChange={(e) => setNewVehicle((p) => ({ ...p, brand: e.target.value }))} />
                <Input placeholder="Modelo *" value={newVehicle.model} onChange={(e) => setNewVehicle((p) => ({ ...p, model: e.target.value }))} />
              </div>
            ) : vehicleMode === "existing" ? (
              <div className="grid gap-2">
                {(clientVehicles ?? []).length > 1 && (
                  <Input
                    placeholder={`Buscar entre os ${(clientVehicles ?? []).length} veículos por placa ou modelo...`}
                    value={vehicleSearch}
                    onChange={(e) => setVehicleSearch(e.target.value)}
                  />
                )}
                <div className="max-h-60 overflow-y-auto overscroll-contain rounded-md border p-1" role="listbox" aria-label="Veículos">
                  {filteredVehicles.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      role="option"
                      aria-selected={v.id === selectedVehicleId}
                      className={`w-full rounded px-2.5 py-2 text-left text-sm ${v.id === selectedVehicleId ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted"}`}
                      onClick={() => setSelectedVehicleId(v.id)}
                    >
                      <span className="font-medium">{v.plate ?? "Sem placa"}</span> · {v.brand} {v.model} {v.year}
                    </button>
                  ))}
                  {clientVehicles && clientVehicles.length === 0 && (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">Este cliente ainda não tem veículo cadastrado.</div>
                  )}
                  {(clientVehicles ?? []).length > 0 && filteredVehicles.length === 0 && (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">Nenhum veículo deste cliente com &quot;{vehicleSearch}&quot;.</div>
                  )}
                  {!clientVehicles && (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">{selectedClient ? "Carregando veículos..." : "Escolha o cliente primeiro."}</div>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="grid gap-1.5 rounded-md border border-dashed px-3 py-2">
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Sparkles className="size-4" />
                    {aiBusy ? "Analisando foto..." : "Foto do carro (IA identifica veículo e problemas)"}
                  </span>
                  <CameraOrGalleryPicker disabled={aiBusy} onFiles={(files) => handleAiPhoto(files[0] ?? null)} />
                </div>
                {aiResult && (
                  <div className="rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground">
                    {aiResult.visibleProblems.length > 0 ? (
                      <>
                        <p className="mb-1 font-medium text-foreground">Problemas visíveis identificados pela IA:</p>
                        <ul className="list-disc pl-4">
                          {aiResult.visibleProblems.map((p, i) => (
                            <li key={i}>{p.description}{p.location ? ` — ${p.location}` : ""}</li>
                          ))}
                        </ul>
                        <label className="mt-2 flex items-center gap-2">
                          <Checkbox checked={includeAiProblems} onCheckedChange={(v) => setIncludeAiProblems(v === true)} />
                          <span>Cadastrar estes problemas no projeto</span>
                        </label>
                      </>
                    ) : (
                      <p>Nenhum problema visível — o veículo foi cadastrado, o campo de problema fica pendente para diagnóstico.</p>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Input placeholder="Marca *" value={newVehicle.brand} onChange={(e) => setNewVehicle((p) => ({ ...p, brand: e.target.value }))} />
                  <Input placeholder="Modelo *" value={newVehicle.model} onChange={(e) => setNewVehicle((p) => ({ ...p, model: e.target.value }))} />
                  <Input placeholder="Ano (opcional)" type="number" value={newVehicle.year} onChange={(e) => setNewVehicle((p) => ({ ...p, year: e.target.value }))} />
                  <Input
                    placeholder="Placa"
                    value={newVehicle.plate}
                    onBlur={handlePlateBlur}
                    onChange={(e) => {
                      // Placa mudou: dados da consulta anterior não valem mais para este carro.
                      setNewVehicle((p) => ({ ...p, plate: e.target.value, version: "", fuelType: "", chassi: "" }));
                      setPlateResult(null);
                    }}
                  />
                  {plateResult && (
                    <div className="rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground sm:col-span-2">
                      <span className="font-medium text-foreground">Confirmado pela placa {plateResult.plate}:</span> {plateLookupSummary(plateResult)}
                    </div>
                  )}
                  <Input
                    className="sm:col-span-2"
                    placeholder="Quilometragem"
                    type="number"
                    value={newVehicle.mileage}
                    onChange={(e) => setNewVehicle((p) => ({ ...p, mileage: e.target.value }))}
                  />
                </div>
              </>
            )}
          </section>

            </>
          )}

          {/* Prioridade */}
          <section className="grid gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Prioridade</Label>
            <Select value={priority} onValueChange={(v) => setPriority(v as ServiceOrderPriority)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {SERVICE_ORDER_PRIORITIES.map((p) => (
                  <SelectItem key={p} value={p}>{PRIORITY_LABELS[p]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </section>

          {!isTow && (
          <>
          {/* SS */}
          <section className="grid gap-2">
            <Label htmlFor="new-project-ss" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">SS (opcional)</Label>
            <Input id="new-project-ss" maxLength={50} placeholder="Ex.: SS12345A" value={ssNumber} onChange={(e) => setSsNumber(e.target.value)} />
          </section>

          {/* Seguro */}
          <section className="grid gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Seguro do veículo</Label>
            <InsuranceFields value={insurance} onChange={setInsurance} idPrefix="new-project" />
          </section>
          </>
          )}

          {!isTow && (
          <>
          {/* Checklist de fotos de avaria pré-existente */}
          <section className="grid gap-2">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Fotos de avarias já existentes (até {MAX_DAMAGE_PHOTOS})
            </Label>
            <CameraOrGalleryPicker
              multiple
              disabled={damagePhotos.length >= MAX_DAMAGE_PHOTOS}
              onFiles={(selected) => {
                const files = selected.slice(0, MAX_DAMAGE_PHOTOS - damagePhotos.length);
                setDamagePhotos((prev) => [...prev, ...files].slice(0, MAX_DAMAGE_PHOTOS));
                // Cópia no aparelho, para anexar também no portal da Localiza.
                const vehiclePlate = existing?.vehicle.plate ?? (vehicleMode === "new" ? newVehicle.plate : clientVehicles?.find((v) => v.id === selectedVehicleId)?.plate);
                const plate = vehiclePlate?.replace(/[^a-z0-9]/gi, "").toUpperCase();
                saveFilesToDevice(files, `avaria-${plate || new Date().toISOString().slice(0, 10)}`, damagePhotos.length);
              }}
            />
            {damagePhotos.length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                {damagePhotos.map((file, i) => (
                  <span key={i} className="flex items-center gap-1 rounded-md border px-2 py-1">
                    {file.name}
                    <button
                      type="button"
                      className="text-destructive"
                      onClick={() => setDamagePhotos((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <Label className="mt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Vídeos de avarias (até {MAX_DAMAGE_VIDEOS}, máx. 100 MB cada)
            </Label>
            <CameraOrGalleryPicker
              kind="video"
              multiple
              cameraLabel="Gravar vídeo"
              galleryLabel="Vídeo da galeria"
              disabled={damageVideos.length >= MAX_DAMAGE_VIDEOS}
              onFiles={(selected) => {
                const { ok, tooBig } = splitOversizedVideos(selected);
                if (tooBig > 0) toast.error(`${tooBig} vídeo(s) acima de 100 MB foram ignorados — grave um vídeo mais curto.`);
                const files = ok.slice(0, MAX_DAMAGE_VIDEOS - damageVideos.length);
                setDamageVideos((prev) => [...prev, ...files].slice(0, MAX_DAMAGE_VIDEOS));
                const vehiclePlate = existing?.vehicle.plate ?? (vehicleMode === "new" ? newVehicle.plate : clientVehicles?.find((v) => v.id === selectedVehicleId)?.plate);
                const plate = vehiclePlate?.replace(/[^a-z0-9]/gi, "").toUpperCase();
                saveFilesToDevice(files, `avaria-${plate || new Date().toISOString().slice(0, 10)}-video`, damageVideos.length);
              }}
            />
            {damageVideos.length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                {damageVideos.map((file, i) => (
                  <span key={i} className="flex items-center gap-1 rounded-md border px-2 py-1">
                    🎥 {file.name}
                    <button
                      type="button"
                      className="text-destructive"
                      onClick={() => setDamageVideos((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Fotos e vídeos também são salvos neste aparelho. Para colocá-los na Localiza, abra o veículo em
              &quot;Em serviço&quot;, clique em &quot;Imagens&quot; e anexe os arquivos salvos.
            </p>
            {(damagePhotos.length > 0 || damageVideos.length > 0) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                // Download comum vai para Arquivos/Downloads; o "Compartilhar" do celular tem
                // "Salvar imagem/vídeo", que grava na galeria.
                onClick={async () => {
                  const shared = await shareFilesToGallery([...damagePhotos, ...damageVideos]);
                  if (!shared) toast.info("Este aparelho não permite salvar direto na galeria — os arquivos já foram baixados.");
                }}
              >
                Salvar na galeria do celular
              </Button>
            )}
            <Button asChild variant="outline" size="sm" className="w-fit">
              <a href={LOCALIZA_TRACKING_URL} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4" />
                Enviar fotos também na Localiza
              </a>
            </Button>
          </section>

          {/* Assinatura do cliente no laudo de entrada — confirma o estado em que o carro
              chegou (avarias acima). Opcional: o cliente pode não estar presente. */}
          <section className="grid gap-2">
            <SignaturePad
              key={signatureKey}
              ref={checkinSignatureRef}
              label="Assinatura do cliente na entrada (opcional)"
              initialImage={signatureImage}
              onImage={setSignatureImage}
            />
          </section>
          </>
          )}
        </div>

        <DialogFooter className="gap-2">
          <span className="mr-auto self-center text-xs text-muted-foreground">O preenchimento fica salvo automaticamente.</span>
          <Button type="button" variant="outline" onClick={discardDraft} disabled={creating}>
            Limpar
          </Button>
          <Button onClick={handleCreate} disabled={creating}>
            {creating ? "Criando..." : "Criar projeto"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const KEY_KEYWORDS: Record<string, string> = {
  "para-choque": "carroceria",
  parachoque: "carroceria",
  porta: "carroceria",
  capo: "carroceria",
  teto: "carroceria",
  lataria: "carroceria",
  pneu: "pneus",
  roda: "pneus",
  freio: "freios",
  farol: "eletrica",
  lanterna: "eletrica",
  bateria: "bateria",
  vidro: "carroceria",
  parabrisa: "carroceria",
  retrovisor: "carroceria",
};

function guessPartKey(text: string): string {
  const normalized = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  for (const [keyword, key] of Object.entries(KEY_KEYWORDS)) {
    if (normalized.includes(keyword)) return key;
  }
  return "carroceria";
}
