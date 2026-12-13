import { useCallback } from "react";
import { useNavigate } from "react-router";

/**
 * Mengembalikan pengguna ke halaman terakhir yang dikunjungi dalam riwayat aplikasi,
 * atau ke `fallbackPath` jika halaman dibuka langsung tanpa riwayat sebelumnya.
 */
export function useGoBack(fallbackPath = "/") {
  const navigate = useNavigate();

  return useCallback(
    (overrideFallback?: string) => {
      const idx =
        typeof window !== "undefined" &&
        window.history.state &&
        typeof (window.history.state as { idx?: unknown }).idx === "number"
          ? (window.history.state as { idx: number }).idx
          : 0;

      if (idx > 0) {
        navigate(-1);
        return;
      }
      navigate(overrideFallback ?? fallbackPath);
    },
    [navigate, fallbackPath],
  );
}
