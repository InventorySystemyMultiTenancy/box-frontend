"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhotoCaptureField } from "@/components/ui/photo-capture-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError } from "@/lib/api";
import { compressImage } from "@/lib/image-compress";
import { FUEL_LEVEL_OPTIONS } from "@/lib/truck-constants";
import type { RecognizedTruckPanel, Truck, TruckTrip } from "@/lib/types";

export function FinishTripDialog({ truck, trip, onSaved }: { truck: Truck; trip: TruckTrip; onSaved: () => void }) {
  const { token } = useAuth();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [endKm, setEndKm] = useState("");
  const [endFuelLevel, setEndFuelLevel] = useState("");
  const [endCondition, setEndCondition] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  // Km de devolução menor que a de início: mostra a km de início para corrigir (pode ter
  // sido digitada errado ao iniciar) e finalizar sem bloqueio.
  const [startKmFix, setStartKmFix] = useState("");
  const kmBelowStart = endKm !== "" && Number(endKm) < trip.startKm;
  const startKmInvalid = kmBelowStart && (startKmFix === "" || Number(startKmFix) > Number(endKm));

  // A mesma foto de devolução (do painel do caminhão) já é lida pela IA pra
  // sugerir a km final — o motorista confere/ajusta antes de confirmar.
  async function handlePhoto(file: File | null) {
    if (!file) {
      setPhoto(null);
      return;
    }
    const compressed = await compressImage(file);
    setPhoto(compressed);
    if (!token) return;
    setReading(true);
    try {
      const { recognized } = await api.recognizeTruckPanel(compressed, token);
      const data = recognized as RecognizedTruckPanel;
      if (data.km != null) setEndKm(String(data.km));
      if (data.fuelLevel) setEndFuelLevel(data.fuelLevel);
      if (data.km != null) {
        toast.success("Painel lido pela IA — confira a km antes de confirmar.");
      } else {
        toast.info("Não consegui ler a km na foto — preencha manualmente.");
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Não foi possível analisar a foto do painel.");
    } finally {
      setReading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!photo) {
      toast.error("Tire a foto de devolução antes de continuar.");
      return;
    }
    if (!endKm) {
      toast.error("Informe a km na devolução.");
      return;
    }
    if (!endFuelLevel) {
      toast.error("Selecione o nível de combustível na devolução.");
      return;
    }
    if (startKmInvalid) {
      toast.error("Corrija a km de início para um valor igual ou menor que a km da devolução.");
      return;
    }
    setSaving(true);
    try {
      await api.finishTruckTrip(
        truck.id,
        trip.id,
        { endKm: Number(endKm), endFuelLevel, endCondition: endCondition || undefined, notes: notes || undefined, photo, startKm: kmBelowStart && startKmFix !== "" ? Number(startKmFix) : undefined },
        token
      );
      toast.success(`Caminhão ${truck.plate} devolvido.`);
      setOpen(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Não foi possível finalizar a pilotagem.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="lg" variant="outline" className="w-full sm:w-auto">Finalizar pilotagem</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Devolver caminhão — {truck.plate}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PhotoCaptureField
              id="end-photo"
              label="Foto da devolução (painel + veículos entregues) *"
              file={photo}
              onChange={handlePhoto}
              busy={reading}
              busyLabel="Lendo painel com IA..."
            />
            <div className="grid gap-1.5">
              <Label htmlFor="end-km">Km na devolução *</Label>
              <Input
                id="end-km"
                type="number"
                inputMode="numeric"
                min="0"
                value={endKm}
                onChange={(e) => {
                  setEndKm(e.target.value);
                  if (e.target.value !== "" && Number(e.target.value) < trip.startKm && startKmFix === "") setStartKmFix(String(trip.startKm));
                }}
                className="h-12 text-lg font-semibold tabular-nums"
              />
              <p className="text-xs text-muted-foreground">Km de início: {trip.startKm.toLocaleString("pt-BR")} km</p>
            </div>
            {kmBelowStart && (
              <div className="grid gap-1.5 rounded-md border border-amber-400/60 bg-amber-50 p-3 sm:col-span-2">
                <Label htmlFor="end-start-km">Km de início desta pilotagem (corrija se foi digitada errado)</Label>
                <Input
                  id="end-start-km"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  value={startKmFix}
                  onChange={(e) => setStartKmFix(e.target.value)}
                  className="h-12 text-lg font-semibold tabular-nums"
                />
                <p className={`text-xs ${startKmInvalid ? "text-destructive" : "text-muted-foreground"}`}>
                  {startKmInvalid
                    ? `A km da devolução (${Number(endKm).toLocaleString("pt-BR")}) é menor que a de início. Ajuste a km de início para ${Number(endKm).toLocaleString("pt-BR")} ou menos.`
                    : "A km de início será corrigida ao finalizar a pilotagem."}
                </p>
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="end-fuel">Combustível na devolução *</Label>
              <Select value={endFuelLevel} onValueChange={setEndFuelLevel}>
                <SelectTrigger id="end-fuel" className="w-full">
                  <SelectValue placeholder="Selecione..." />
                </SelectTrigger>
                <SelectContent>
                  {FUEL_LEVEL_OPTIONS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid sm:col-span-2 gap-1.5">
              <Label htmlFor="end-condition">Estado do caminhão</Label>
              <Input id="end-condition" value={endCondition} onChange={(e) => setEndCondition(e.target.value)} />
            </div>
            <div className="grid sm:col-span-2 gap-1.5">
              <Label htmlFor="end-notes">Observações</Label>
              <Input id="end-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={saving || reading}>
              {saving ? "Devolvendo..." : "Confirmar devolução"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
