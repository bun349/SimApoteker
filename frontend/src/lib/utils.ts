export const cn = (...c: (string | false | null | undefined)[]) =>
  c.filter(Boolean).join(" ");

const tz = "Asia/Jakarta";

const wibDayKey = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: tz,
  }).format(d);

export const formatDeadline = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: tz,
  }).format(d);
  const timePart = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: tz,
  })
    .format(d)
    .replace(/\./g, ":");
  return `${datePart}, ${timePart} WIB`;
};

export const formatDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const now = new Date();
  const sameDay = wibDayKey(d) === wibDayKey(now);
  const time = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz,
  }).format(d).replace(/\./g, ":");
  if (sameDay) return `Hari ini, ${time} WIB`;
  const date = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit", month: "short", year: "numeric", timeZone: tz,
  }).format(d);
  return `${date}, ${time} WIB`;
};

export const scoreTone = (s: number) =>
  s >= 85 ? "text-emerald-700" : s >= 70 ? "text-navy-800" : "text-red-700";

/** Parse nilai input `<input type="datetime-local">` sebagai waktu WIB (+07:00) ke epoch ms. */
export function parseWibDatetimeLocal(val: string): number {
  const s = (val || "").trim();
  if (!s) return NaN;
  if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(s)) {
    return Date.parse(s);
  }
  const normalized = s.length === 16 ? `${s}:00+07:00` : `${s}+07:00`;
  return Date.parse(normalized);
}

export function clearVikieSessionStorage(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith("vikie_")) keys.push(k);
    }
    for (const k of keys) sessionStorage.removeItem(k);
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

export const formatShortDate = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", {
    day: "2-digit", month: "short", year: "numeric", timeZone: tz,
  }).format(new Date(iso));

/**
 * Membersihkan teks signa agar tidak mengulang nama obat di awal
 * dan tidak menampilkan penjelasan arti signa di dalam tanda kurung.
 */
export function cleanSigna(raw: string, drugName?: string): string {
  let text = (raw || "").trim();
  if (!text) return "";

  // Hilangkan penjelasan arti signa di dalam tanda kurung, misal "(Diminum 2 kali sehari ...)"
  text = text.replace(/\s*\([^)]*\)/g, "").trim();

  // Hilangkan awalan "Nama Obat:" jika ada
  const colonIdx = text.indexOf(":");
  if (colonIdx > 0 && colonIdx < 60) {
    const prefix = text.slice(0, colonIdx).trim().toLowerCase();
    const after = text.slice(colonIdx + 1).trim();
    const drugFirstWord = (drugName || "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    const drugLower = (drugName || "").trim().toLowerCase();

    const matchesDrug =
      (drugFirstWord.length >= 3 && (prefix.includes(drugFirstWord) || drugLower.includes(prefix))) ||
      /^(?:s|sig|signa)\b/i.test(after);

    if (matchesDrug && after) {
      text = after;
    }
  }

  return text.replace(/\s{2,}/g, " ").trim();
}

/**
 * Mengubah label jenis/kategori skenario (mis. "RESEP AKUT", "resep_kronis", "SWAMEDIKASI")
 * menjadi format Title Case yang rapi tanpa huruf kapital semua.
 */
export function formatCategoryLabel(raw?: string | null): string {
  const s = (raw || "").trim().toLowerCase().replace(/_/g, " ");
  if (!s) return "";
  if (s === "resep akut") return "Resep Akut";
  if (s === "resep kronis") return "Resep Kronis";
  if (s === "swamedikasi") return "Swamedikasi";
  return s.replace(/\b\w/g, (ch) => ch.toUpperCase());
}
