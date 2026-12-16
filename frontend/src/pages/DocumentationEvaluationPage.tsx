import { useLocation, useSearchParams } from "react-router";
import { ArrowLeft } from "lucide-react";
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
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 pb-12">
      <div data-tour="doc-eval-header" className="print:hidden">
        <button
          type="button"
          onClick={() => goBack()}
          className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition hover:bg-cream"
        >
          <ArrowLeft size={15} /> Kembali
        </button>
      </div>

      <div data-tour="doc-eval-panel">
        <DocumentationEvaluationPanel sessionId={sessionId} isDosenView={isDosenView} />
      </div>
    </div>
  );
}
