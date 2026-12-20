import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  ClipboardCheck,
  FilePlus2,
  Pencil,
  RotateCcw,
  SlidersHorizontal,
  Stethoscope,
  UserRound,
} from "lucide-react";
import { buatVersiBaru, fetchDraft } from "@/api/wizard";
import { useAuthStore } from "@/store/authStore";
import { useGoBack } from "@/hooks/useGoBack";
import { useChangeStatus } from "@/hooks/useSkenario";
import { jenisMeta } from "@/lib/skenario";
import { MODES, normalizeModes } from "@/lib/finalisasi";
import { parseFokusKiePoints } from "@/lib/wizard";
import { cn } from "@/lib/utils";
import { TabInstrumen, TabKlinis, TabNilai, TabProfil } from "@/components/dosen/detail/DetailTabs";

const TABS = [
  { key: "profil", label: "Profil & Persona Pasien", icon: UserRound },
  { key: "klinis", label: "Data Klinis Khusus", icon: Stethoscope },
  { key: "instrumen", label: "Instrumen Penilaian", icon: ClipboardCheck },
  { key: "nilai", label: "Konfigurasi Nilai", icon: SlidersHorizontal },
] as const;

const nextGuess = (v: string) => {
  const m = v.match(/^(\d+)\.(\d+)$/);
  return m ? `${m[1]}.${Number(m[2]) + 1}` : v;
};

function Dialog({
  title,
  children,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [busy, onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-black/50 p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dlg-title"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="dlg-title" className="font-serif text-lg font-bold">
          {title}
        </h2>
        <div className="mt-3 text-sm leading-relaxed text-muted">{children}</div>
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-line px-4 py-2.5 text-sm font-semibold hover:bg-cream disabled:opacity-60"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-lg bg-gold-400 px-4 py-2.5 text-sm font-bold text-navy-900 hover:brightness-95 disabled:opacity-60"
          >
            {busy ? "Memproses..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const Notice = ({ children }: { children: ReactNode }) => {
  const goBack = useGoBack("/dosen/kasus");
  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-line bg-white p-8 text-center text-sm shadow-sm">
      {children}
      <p className="mt-4">
        <button
          type="button"
          onClick={() => goBack()}
          className="font-semibold text-navy-900 underline"
        >
          Kembali
        </button>
      </p>
    </div>
  );
};

export default function DetailKasusPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const goBack = useGoBack("/dosen/kasus");
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const ownerId = useAuthStore((s) => s.profile?.id);
  const [dialog, setDialog] = useState(false);

  const q = useQuery({
    queryKey: ["skenario", "draft", id],
    queryFn: () => fetchDraft(id!, ownerId!),
    enabled: !!id && !!ownerId,
  });

  const change = useChangeStatus(ownerId);

  const revise = useMutation({
    mutationFn: () => {
      if (!ownerId) throw new Error("Sesi tidak valid");
      return buatVersiBaru(id!, ownerId);
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["skenario"] });
      navigate(`/dosen/kasus/${r.id}/susun?langkah=1`);
    },
  });

  if (q.isLoading) return <div className="animate-pulse text-muted">Memuat detail skenario...</div>;
  if (q.isError) return <Notice>Gagal memuat skenario.</Notice>;
  if (!q.data) return <Notice>Skenario tidak ditemukan atau bukan milik Anda.</Notice>;

  const d = q.data;
  const tab = TABS.find((t) => t.key === sp.get("tab"))?.key ?? "profil";
  const meta = jenisMeta(d.jenis);

  const statusLabel =
    d.status === "rilis"
      ? "Rilis Resmi • Beku"
      : d.status === "arsip"
        ? "Arsip"
        : "Draf";

  const statusCls =
    d.status === "rilis"
      ? "bg-lime-100 text-lime-800"
      : d.status === "arsip"
        ? "bg-gray-200 text-gray-700"
        : "bg-gold-100 text-amber-800";

  const effectiveModes = normalizeModes(d.modeRilis);
  const modes = MODES.filter((m) => effectiveModes.includes(m.key));
  const canRevise = d.status === "rilis";
  const archived = d.status === "arsip";

  const toggleArchive = () => {
    if (!archived && !window.confirm(`Arsipkan ${d.kode} v${d.versi}? Skenario tidak akan muncul di bank soal.`)) {
      return;
    }
    change.mutate({
      id: d.id,
      status: archived ? (d.beku ? "rilis" : "draft") : "arsip",
    });
  };

  const btn =
    "inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2.5 text-sm font-semibold transition disabled:opacity-60";

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-5">
      <button
        type="button"
        onClick={() => goBack()}
        className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-cream"
      >
        <ArrowLeft size={15} /> Kembali
      </button>

      {/* Header */}
      <header data-tour="detail-kasus-header" className="rounded-2xl border border-line bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted">{d.kode}</span>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <span className={cn("h-2 w-2 rounded-full", meta.dot)} /> {meta.label}
              </span>
              <span className="rounded-full bg-sky-100 px-2.5 py-1 text-[11px] font-semibold text-navy-800">
                v{d.versi}
              </span>
              <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-semibold", statusCls)}>{statusLabel}</span>
              {modes.map((m) => (
                <span key={m.key} className="rounded-full border border-line px-2.5 py-1 text-[11px] font-medium">
                  {m.key === "praktikum" ? "Tugas Praktikum" : "Katalog Mandiri"}
                </span>
              ))}
            </div>
            <h1 className="mt-3 font-serif text-2xl font-bold leading-snug sm:text-3xl">{d.judul}</h1>
            {d.instruksiTugas && (
              <p className="mt-2 text-sm leading-relaxed text-muted">
                <span className="font-semibold text-ink">Instruksi Tugas (Brief Mahasiswa):</span>{" "}
                {d.instruksiTugas}
              </p>
            )}
            {(() => {
              const fokusPoints = parseFokusKiePoints(d.fokusKie);
              if (fokusPoints.length === 0) return null;
              return (
                <div className="mt-2.5 rounded-xl border border-line bg-cream/70 px-4 py-3 text-sm">
                  <p className="text-xs font-semibold uppercase tracking-wide text-navy-900">
                    Fokus KIE (Kompetensi Klinis Inti)
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink/85">
                    {fokusPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              );
            })()}
            {/* Status Formulir Dokumentasi Konseling */}
            <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-cream/70 px-4 py-2.5 text-xs">
              <span className="font-semibold text-navy-900">
                Formulir Dokumentasi (Permenkes 73/2016):
              </span>
              {d.wajibDokumentasi ? (
                <>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Aktif
                  </span>
                  {d.formulirDokumentasi.length > 0 ? (
                    d.formulirDokumentasi.map((f) => (
                      <span
                        key={f}
                        className="rounded-full border border-navy-900/20 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-navy-900"
                      >
                        {f === "Formulir 5"
                          ? "Formulir 5 (Catatan Pengobatan Pasien)"
                          : "Formulir 7 (Dokumentasi Konseling)"}
                      </span>
                    ))
                  ) : (
                    <span className="text-muted">Belum ada formulir dipilih</span>
                  )}
                </>
              ) : (
                <>
                  <span className="rounded-full bg-slate-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                    Tidak Aktif
                  </span>
                  <span className="text-muted">
                    Mahasiswa langsung ke Rapor Evaluasi setelah simulasi selesai.
                  </span>
                </>
              )}
            </div>
          </div>

          <div data-tour="detail-kasus-actions" className="flex flex-wrap gap-2">
            {canRevise && (
              <button
                type="button"
                onClick={() => setDialog(true)}
                className={cn(btn, "bg-gold-400 font-bold text-navy-900 hover:brightness-95")}
              >
                <FilePlus2 size={15} /> Buat Versi Baru
              </button>
            )}
            {!d.beku && !archived && (
              <Link
                to={`/dosen/kasus/${d.id}/susun`}
                className={cn(btn, "bg-gold-400 font-bold text-navy-900 hover:brightness-95")}
              >
                <Pencil size={15} /> Lanjutkan Penyusunan
              </Link>
            )}
            <button
              type="button"
              onClick={toggleArchive}
              disabled={change.isPending}
              className={cn(btn, "border border-line bg-white hover:bg-cream")}
            >
              {archived ? (
                <>
                  <RotateCcw size={15} /> Pulihkan
                </>
              ) : (
                <>
                  <Archive size={15} /> Arsipkan Kasus
                </>
              )}
            </button>
          </div>
        </div>
        {change.isError && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
            Gagal mengubah status skenario. Coba lagi.
          </p>
        )}
      </header>

      {/* Tab */}
      <div data-tour="detail-kasus-tabs" role="tablist" className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1 shadow-sm">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            data-tour-kasus-tab={t.key}
            aria-selected={tab === t.key}
            onClick={() => setSp({ tab: t.key }, { replace: true })}
            className={cn(
              "flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2.5 text-xs font-semibold transition",
              tab === t.key ? "bg-navy-900 text-white" : "text-muted hover:text-ink",
            )}
          >
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      <div data-tour="detail-kasus-tabpanel" role="tabpanel">
        {tab === "profil" && <TabProfil d={d} />}
        {tab === "klinis" && <TabKlinis d={d} />}
        {tab === "instrumen" && <TabInstrumen d={d} />}
        {tab === "nilai" && <TabNilai d={d} />}
      </div>

      {dialog && (
        <Dialog
          title="Buat Versi Baru?"
          confirmLabel="Lanjutkan"
          busy={revise.isPending}
          error={revise.isError ? (revise.error as Error).message : null}
          onConfirm={() => revise.mutate()}
          onClose={() => setDialog(false)}
        >
          Revisi akan membuat draf versi baru (v{nextGuess(d.versi)}). Versi lama (v{d.versi}) tetap
          tersimpan untuk riwayat ujian. Lanjutkan?
        </Dialog>
      )}
    </div>
  );
}