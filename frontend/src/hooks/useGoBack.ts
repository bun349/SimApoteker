import { useCallback } from "react";
import { useNavigate } from "react-router";

/**
 * Mengembalikan pengguna langsung ke halaman induk (`fallbackPath`) dari halaman saat ini,
 * bukan ke riwayat browser sebelumnya agar perpindahan antar menu Sidebar tidak mengganggu arah tombol Kembali.
 */
export function useGoBack(fallbackPath = "/") {
  const navigate = useNavigate();

  return useCallback(
    (overrideFallback?: string) => {
      navigate(overrideFallback ?? fallbackPath);
    },
    [navigate, fallbackPath],
  );
}
