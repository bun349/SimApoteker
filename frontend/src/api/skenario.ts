import { supabase } from "@/lib/supabase";
import { normalizeModes } from "@/lib/finalisasi";
import { parseFokusKiePoints } from "@/lib/wizard";
import { PAGE_SIZE, SORTS, STATUS_GROUPS, tabOf } from "@/lib/skenario";
import type { Skenario, SkenarioPage, SkenarioQuery } from "@/types/skenario";

const COLS =
  "id, kode_skenario, versi, status_rilis, judul, jenis, memuat_ddi, fokus_kie, instruksi_tugas, progres_langkah, frozen_at, updated_at, kunci_konten";

interface Row {
  id: string;
  kode_skenario: string;
  versi: string;
  status_rilis: string;
  judul: string;
  jenis: string;
  memuat_ddi: boolean;
  fokus_kie: string | null;
  instruksi_tugas: string | null;
  progres_langkah: number;
  frozen_at: string | null;
  updated_at: string;
  kunci_konten: unknown;
}

function countButir(k: unknown): number {
  if (!k || typeof k !== "object") return 0;
  if (Array.isArray(k)) return k.length;
  const obj = k as Record<string, unknown>;
  if (Array.isArray(obj.butir)) return obj.butir.length;
  if (Array.isArray(obj.items)) return obj.items.length;
  return Object.entries(obj).reduce<number>((n, [key, v]) => {
    if (Array.isArray(v)) return n + v.length;
    if (/^K-\d+/i.test(key) && v && typeof v === "object") return n + 1;
    return n;
  }, 0);
}

const toSkenario = (r: Row): Skenario => ({
  id: r.id,
  kode: r.kode_skenario,
  versi: r.versi,
  status: r.status_rilis,
  judul: r.judul,
  jenis: r.jenis,
  memuatDdi: r.memuat_ddi,
  deskripsi: (() => {
    const pts = parseFokusKiePoints(r.fokus_kie);
    if (pts.length > 0) return pts.map((p) => `• ${p}`).join("  ");
    return r.instruksi_tugas ?? "";
  })(),
  progresLangkah: r.progres_langkah,
  beku: !!r.frozen_at,
  updatedAt: r.updated_at,
  butir: countButir(r.kunci_konten),
});

export async function fetchSkenario(ownerId: string, q: SkenarioQuery): Promise<SkenarioPage> {
  const from = (q.page - 1) * PAGE_SIZE;

  let query = supabase
    .from("skenario_praktikum")
    .select(COLS, { count: "exact" })
    .eq("id_dosen_penyusun", ownerId)
    .in("status_rilis", STATUS_GROUPS[q.tab]);

  if (q.jenis !== "semua") query = query.eq("jenis", q.jenis);

  // Buang karakter yang merusak sintaks filter PostgREST
  const term = q.search.trim().replace(/[%,()*]/g, " ").trim();
  if (term) {
    query = query.or(
      `judul.ilike.%${term}%,kode_skenario.ilike.%${term}%,fokus_kie.ilike.%${term}%,instruksi_tugas.ilike.%${term}%`
    );
  }

  const s = SORTS[q.sort];
  const { data, error, count } = await query
    .order(s.col, { ascending: s.asc })
    .range(from, from + PAGE_SIZE - 1);

  if (error) throw error;
  return { items: ((data ?? []) as Row[]).map(toSkenario), total: count ?? 0 };
}

export interface TabCounts {
  rilis: number;
  draft: number;
  arsip: number;
  total: number;
}

export async function fetchTabCounts(ownerId: string): Promise<TabCounts> {
  const { data, error } = await supabase
    .from("skenario_praktikum")
    .select("status_rilis")
    .eq("id_dosen_penyusun", ownerId);

  if (error) throw error;

  const counts: TabCounts = { rilis: 0, draft: 0, arsip: 0, total: 0 };

  for (const r of (data ?? []) as { status_rilis: string }[]) {
    counts[tabOf(r.status_rilis)] += 1;
    counts.total += 1;
  }

  return counts;
}

export async function setStatusRilis(ownerId: string, id: string, status: string) {
  const nowIso = new Date().toISOString();
  const { error } = await supabase
    .from("skenario_praktikum")
    .update({ status_rilis: status, updated_at: nowIso })
    .eq("id", id)
    .eq("id_dosen_penyusun", ownerId);
  if (error) throw error;

  // Jika skenario diarsipkan, seluruh penugasan terkait yang masih aktif/selesai ikut masuk ke Arsip
  // agar langsung hilang dari daftar tugas aktif mahasiswa namun riwayat nilai tetap aman di Rekap.
  if (status === "arsip") {
    await supabase
      .from("tugas_praktikum")
      .update({ status: "Diarsipkan", updated_at: nowIso })
      .eq("id_skenario", id)
      .neq("status", "Diarsipkan");
  }
}

export async function updateModeRilis(ownerId: string, id: string, modes: string[]) {
  const safeModes = normalizeModes(modes);
  const { error } = await supabase
    .from("skenario_praktikum")
    .update({ 
      mode_rilis: safeModes, 
      updated_at: new Date().toISOString() 
    })
    .eq("id", id)
    .eq("id_dosen_penyusun", ownerId);
    
  if (error) {
    console.error("Gagal update mode rilis:", error);
    throw new Error("Gagal mengubah akses rilis. Periksa koneksi Anda.");
  }
}