import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/store/authStore";

export type HttpStatusError = Error & { status?: number };

export function isClientAuthOrStateError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: unknown }).status;
  return (
    typeof status === "number" &&
    (status === 400 ||
      status === 401 ||
      status === 403 ||
      status === 404 ||
      status === 409 ||
      status === 422)
  );
}

export async function throwIfClientHttpError(
  res: Response,
  fallbackMessage: string,
): Promise<void> {
  if (
    res.status === 400 ||
    res.status === 401 ||
    res.status === 403 ||
    res.status === 404 ||
    res.status === 409 ||
    res.status === 422
  ) {
    const body = await res.json().catch(() => null);
    const err = new Error(
      typeof body?.detail === "string" && body.detail.trim()
        ? body.detail
        : fallbackMessage,
    ) as HttpStatusError;
    err.status = res.status;
    throw err;
  }
}

/**
 * Ambil header Authorization Bearer secara sinkron dari Zustand auth store
 * (aman dipanggil dari event beforeunload/pagehide untuk fetch keepalive).
 */
export function getAuthHeadersSync(
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  try {
    const token = useAuthStore.getState().session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Abaikan jika store belum siap
  }
  return headers;
}

/**
 * Ambil header Authorization Bearer dari sesi Supabase aktif untuk request ke backend FastAPI.
 */
export async function getAuthHeaders(
  extra?: Record<string, string>,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token ?? useAuthStore.getState().session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    const fallbackToken = useAuthStore.getState().session?.access_token;
    if (fallbackToken) {
      headers.Authorization = `Bearer ${fallbackToken}`;
    }
  }
  return headers;
}
