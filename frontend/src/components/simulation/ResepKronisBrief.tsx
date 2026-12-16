import type { CaseDetail } from "@/types/simulation";
import { CaseBriefBento, type SessionKind } from "./CaseBriefBento";

export function ResepKronisBrief({ c, mode }: { c: CaseDetail; mode: SessionKind }) {
  return <CaseBriefBento c={c} mode={mode} variant="kronis" />;
}
