import type { CaseDetail } from "@/types/simulation";
import { CaseBriefBento, type SessionKind } from "./CaseBriefBento";

export type { SessionKind };

export function SwamedikasiBrief({ c, mode }: { c: CaseDetail; mode: SessionKind }) {
  return <CaseBriefBento c={c} mode={mode} variant="swamedikasi" />;
}
