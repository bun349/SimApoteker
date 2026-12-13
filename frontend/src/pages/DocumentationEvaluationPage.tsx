import { useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { ArrowLeft, FileText } from "lucide-react";
import { DocumentationEvaluationPanel } from "@/components/rapor/DocumentationEvaluationPanel";
import { useAuthStore } from "@/store/authStore";
import { useGoBack } from "@/hooks/useGoBack";

export default function DocumentationEvaluationPage() {
  const [sp] = useSearchParams();
  const location = useLocation();
  const profile = useAuthStore((s) => s.profile);
  const isDosenView = profile?.peran === "dosen" || location.pathname.startsWith("/dosen");
  const sessionId = sp.get("sesi") ?? "";
  const raporPath = isDosenView ? "/dosen/rapor" : "/rapor";
  const goBack = useGoBack(
    sessionId
      ? `${raporPath}?sesi=${encodeURIComponent(sessionId)}`
      : isDosenView
        ? "/dosen/rekap"
        : "/rapor",
  );
  const [answersOpen, setAnswersOpen] = useState(false);
  const [hasDocumentation, setHasDocumentation] = useState(false);

  if (!sessionId) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-line bg-white p-6 text-center">
        <p className="text-sm text-muted">ID sesi tidak ditemukan.</p>
        <button
          type="button"
          onClick={() => goBack()}
          className="mt-4 rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white"
        >
          Kembali
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-12">
      <div data-tour="doc-eval-header" className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-900 hover:underline"
        >
          <ArrowLeft size={14} /> Kembali
        </button>

        {hasDocumentation && (
          <button
            type="button"
            onClick={() => setAnswersOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 transition hover:bg-slate-50"
          >
            <FileText size={14} /> Lihat Jawaban Dokumentasi
          </button>
        )}
      </div>

      <header className="border-b border-line pb-4">
        <p className="text-xs font-medium text-muted">
          {isDosenView ? "Portal Dosen UNPAD" : "Portal Mahasiswa UNPAD"} /{" "}
          <span className="font-semibold text-olive-600">Penilaian Dokumentasi</span>
        </p>
        <h1 className="mt-1 text-2xl font-bold text-navy-900">
          Rapor Dokumentasi Konseling
        </h1>
        <p className="mt-1 text-xs text-muted">
          Penilaian berdasarkan Kelengkapan, Akurasi Klinis, dan Kesesuaian Transkrip (Formulir 5 &amp; 7
          Permenkes 73/2016).
        </p>
      </header>

      <div data-tour="doc-eval-panel">
        <DocumentationEvaluationPanel
        sessionId={sessionId}
        isDosenView={isDosenView}
        answersModalOpen={answersOpen}
        onCloseAnswersModal={() => setAnswersOpen(false)}
        onHasDocumentationChange={setHasDocumentation}
      />
      </div>
    </div>
  );
}
