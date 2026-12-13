// hooks/useCaseDetail.ts
import { useQuery } from "@tanstack/react-query";
import { fetchCaseDetail } from "@/api/cases";
import type { CaseMode } from "@/types/simulation";

export const useCaseDetail = (
  id: string | undefined,
  mode: CaseMode,
  tugasId?: string | null,
) =>
  useQuery({
    queryKey: ["case", id, mode, tugasId ?? null],
    queryFn: () => fetchCaseDetail(id!, mode, tugasId),
    enabled: !!id,
  });