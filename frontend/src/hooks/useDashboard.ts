import { useQuery } from "@tanstack/react-query";
import { fetchDashboard } from "@/api/dashboard";

export const useDashboard = (enabled = true) =>
  useQuery({
    queryKey: ["dashboard"],
    queryFn: fetchDashboard,
    staleTime: 60_000,
    enabled,
  });