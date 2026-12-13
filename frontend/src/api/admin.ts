import { supabase } from "@/lib/supabase";

const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "") || "";

export type AdminManagedRole = "mahasiswa" | "dosen";

export interface AdminAuditLogItem {
  id: string;
  action: string;
  kategori?: string;
  title: string;
  detail: string;
  actor_name: string;
  actor_email: string;
  status: "sukses" | "sebagian" | "peringatan" | "gagal" | string;
  entitas?: string | null;
  entitas_id?: string | null;
  meta?: Record<string, unknown>;
  created_at: string;
}

export interface AdminServiceHealthItem {
  ok: boolean;
  label: string;
  detail: string;
}

export interface AdminHealthStatus {
  database: AdminServiceHealthItem;
  auth_admin: AdminServiceHealthItem;
  ai_evaluator: AdminServiceHealthItem;
  speech_stt?: AdminServiceHealthItem;
  patient_tts?: AdminServiceHealthItem;
  checked_at: string;
}

export interface AdminOverviewResponse {
  kpi: {
    total_mahasiswa_aktif: number;
    total_mahasiswa: number;
    total_dosen_aktif: number;
    total_dosen: number;
    kelas_aktif: number;
    total_kelas: number;
    tahun_ajaran_berjalan: string;
    belum_ganti_password: number;
  };
  recent_logs: AdminAuditLogItem[];
  health: AdminHealthStatus;
}

export interface AdminClassOption {
  id: string;
  nama_kelas: string;
  kode_kelas: string;
  tahun_ajaran: string;
  is_active: boolean;
  status?: string;
}

export interface AdminUserItem {
  id: string;
  auth_user_id?: string | null;
  nama_lengkap: string;
  nomor_induk: string;
  email: string;
  peran: AdminManagedRole;
  id_kelas?: string | null;
  nama_kelas?: string | null;
  kode_kelas?: string | null;
  kelas_diampu: Array<{
    id: string;
    nama_kelas: string;
    kode_kelas: string;
    peran: string;
  }>;
  tanggal_lahir?: string | null;
  must_change_password: boolean;
  is_active: boolean;
  created_at?: string | null;
}

export interface AdminUsersResponse {
  items: AdminUserItem[];
  total: number;
  classes: AdminClassOption[];
}

export interface AdminImportFailedRow {
  baris: number;
  email: string;
  alasan: string;
}

export interface AdminImportPreviewRow {
  baris: number;
  nama_lengkap: string;
  nomor_induk: string;
  email: string;
  kelas: string;
  tanggal_lahir: string;
  valid: boolean;
  alasan: string | null;
}

export interface AdminImportResult {
  dry_run: boolean;
  total_baris: number;
  berhasil: number;
  gagal: number;
  detail_gagal: AdminImportFailedRow[];
  preview_rows?: AdminImportPreviewRow[];
}

export interface AdminClassLecturer {
  id_dosen: string;
  nama_lengkap: string;
  nomor_induk: string;
  email: string;
  peran: string;
}

export type ClassStatus = "aktif" | "arsip";

export interface AdminClassItem {
  id: string;
  nama_kelas: string;
  kode_kelas: string;
  tahun_ajaran: string;
  status: ClassStatus;
  is_active: boolean;
  created_at?: string | null;
  lecturers: AdminClassLecturer[];
  member_ids: string[];
  member_count: number;
  tugas_count: number;
  can_delete: boolean;
}

export interface AdminClassesResponse {
  items: AdminClassItem[];
  tahun_ajaran_list: string[];
  dosen_options: Array<{
    id: string;
    nama_lengkap: string;
    nomor_induk: string;
    email: string;
    is_active: boolean;
  }>;
  mahasiswa_options: Array<{
    id: string;
    nama_lengkap: string;
    nomor_induk: string;
    email: string;
    id_kelas?: string | null;
    is_active: boolean;
  }>;
}

export interface AdminAuditResponse {
  logs: AdminAuditLogItem[];
  health: AdminHealthStatus;
}

async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Sesi autentikasi tidak ditemukan. Silakan masuk ulang.");
  }
  return token;
}

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken();
  const headers = new Headers(init?.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  if (!(init?.body instanceof FormData) && !headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    throw new Error(
      "Layanan server sedang tidak dapat dijangkau. Periksa koneksi lalu coba muat ulang halaman.",
    );
  }

  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const rawDetail = body && (body.detail ?? body.message);
    if (typeof rawDetail === "string" && rawDetail.trim()) {
      throw new Error(rawDetail);
    }
    if (Array.isArray(rawDetail) && rawDetail.length > 0) {
      const FIELD_LABELS: Record<string, string> = {
        nama_kelas: "Nama kelas",
        kode_kelas: "Kode kelas",
        tahun_ajaran: "Tahun ajaran",
        nama_lengkap: "Nama lengkap",
        nomor_induk: "NPM/NIP",
        email: "Email",
        tanggal_lahir: "Tanggal lahir",
        role: "Peran",
      };
      const msgs = rawDetail
        .slice(0, 3)
        .map((item: any) => {
          const loc = Array.isArray(item?.loc) ? item.loc : [];
          const fieldKey = String(loc[loc.length - 1] || "");
          const label = FIELD_LABELS[fieldKey] || fieldKey;
          const msg = String(item?.msg || "format tidak valid");
          return label ? `${label}: ${msg}` : msg;
        })
        .filter(Boolean);
      if (msgs.length > 0) {
        throw new Error(`Data belum sesuai — ${msgs.join("; ")}.`);
      }
    }
    throw new Error(`Permintaan gagal (${res.status} ${res.statusText})`);
  }

  return body as T;
}

// =========================================================================
// 1. OVERVIEW & AUDIT
// =========================================================================
export function fetchAdminOverviewApi(): Promise<AdminOverviewResponse> {
  return adminFetch<AdminOverviewResponse>("/api/admin/overview");
}

export function fetchAdminAuditApi(): Promise<AdminAuditResponse> {
  return adminFetch<AdminAuditResponse>("/api/admin/audit");
}

// =========================================================================
// 2. MANAJEMEN PENGGUNA
// =========================================================================
export function fetchAdminUsersApi(params: {
  role: AdminManagedRole;
  idKelas?: string;
  isActive?: string;
  passwordStatus?: string;
  search?: string;
}): Promise<AdminUsersResponse> {
  const qs = new URLSearchParams();
  qs.set("role", params.role);
  if (params.idKelas && params.idKelas !== "semua") qs.set("id_kelas", params.idKelas);
  if (params.isActive && params.isActive !== "semua") qs.set("is_active", params.isActive);
  if (params.passwordStatus && params.passwordStatus !== "semua") {
    qs.set("password_status", params.passwordStatus);
  }
  if (params.search && params.search.trim()) qs.set("search", params.search.trim());
  return adminFetch<AdminUsersResponse>(`/api/admin/users?${qs.toString()}`);
}

export function createAdminUserApi(payload: {
  role: AdminManagedRole;
  nama_lengkap: string;
  nomor_induk: string;
  email: string;
  tanggal_lahir: string;
  id_kelas?: string | null;
}) {
  return adminFetch<{ user: AdminUserItem; default_password_format: string }>("/api/admin/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function importAdminUsersApi(params: {
  file: File;
  role: AdminManagedRole;
  dryRun?: boolean;
}): Promise<AdminImportResult> {
  const fd = new FormData();
  fd.append("file", params.file);
  fd.append("role", params.role);
  fd.append("dry_run", params.dryRun ? "true" : "false");
  return adminFetch<AdminImportResult>("/api/admin/users/import", {
    method: "POST",
    body: fd,
  });
}

export function updateAdminUserApi(
  userId: string,
  payload: {
    nama_lengkap?: string;
    nomor_induk?: string;
    email?: string;
    tanggal_lahir?: string | null;
    id_kelas?: string | null;
    update_kelas?: boolean;
  },
) {
  return adminFetch<AdminUserItem>(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function resetAdminUserPasswordApi(userId: string, tanggalLahir?: string) {
  return adminFetch<{
    id: string;
    email: string;
    tanggal_lahir: string;
    must_change_password: boolean;
    message: string;
  }>(`/api/admin/users/${encodeURIComponent(userId)}/reset-password`, {
    method: "POST",
    body: JSON.stringify(tanggalLahir ? { tanggal_lahir: tanggalLahir } : {}),
  });
}

export function toggleAdminUserStatusApi(userId: string, isActive: boolean) {
  return adminFetch<{ id: string; is_active: boolean }>(
    `/api/admin/users/${encodeURIComponent(userId)}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ is_active: isActive }),
    },
  );
}

// =========================================================================
// 3. MANAJEMEN KELAS & TAHUN AJARAN
// =========================================================================
export function fetchAdminClassesApi(): Promise<AdminClassesResponse> {
  return adminFetch<AdminClassesResponse>("/api/admin/classes");
}

export function createAdminClassApi(payload: {
  nama_kelas: string;
  kode_kelas?: string;
  tahun_ajaran: string;
  is_active: boolean;
  status?: ClassStatus;
  lecturers: Array<{ id_dosen: string; peran: string }>;
}) {
  return adminFetch<AdminClassItem>("/api/admin/classes", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateAdminClassApi(
  classId: string,
  payload: {
    nama_kelas?: string;
    kode_kelas?: string;
    tahun_ajaran?: string;
    is_active?: boolean;
    status?: ClassStatus;
  },
) {
  return adminFetch<AdminClassItem>(`/api/admin/classes/${encodeURIComponent(classId)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function toggleAdminClassStatusApi(classId: string, status: ClassStatus) {
  return adminFetch<{ id: string; status: ClassStatus; is_active: boolean }>(
    `/api/admin/classes/${encodeURIComponent(classId)}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ status }),
    },
  );
}

export function deleteAdminClassApi(classId: string) {
  return adminFetch<{ id: string; deleted: boolean }>(
    `/api/admin/classes/${encodeURIComponent(classId)}`,
    {
      method: "DELETE",
    },
  );
}

export function plotAdminClassLecturersApi(
  classId: string,
  lecturers: Array<{ id_dosen: string; peran: string }>,
) {
  return adminFetch<{ id_kelas: string; total_dosen: number }>(
    `/api/admin/classes/${encodeURIComponent(classId)}/lecturers`,
    {
      method: "PUT",
      body: JSON.stringify({ lecturers }),
    },
  );
}

export function updateAdminClassMembersApi(classId: string, mahasiswaIds: string[]) {
  return adminFetch<{ id_kelas: string; total_mahasiswa: number }>(
    `/api/admin/classes/${encodeURIComponent(classId)}/members`,
    {
      method: "PUT",
      body: JSON.stringify({ mahasiswa_ids: mahasiswaIds }),
    },
  );
}

// =========================================================================
// 4. TEMPLATE CSV UNDUH LANGSUNG
// =========================================================================
function triggerCsvDownload(filename: string, lines: string[]) {
  const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadMahasiswaTemplateCsv(sampleClassCode = "A2026") {
  triggerCsvDownload("template_impor_mahasiswa_vikie.csv", [
    "nama_lengkap,npm,email,kode_kelas,tanggal_lahir",
    `Budi Santoso,260110220001,budi22001@mail.unpad.ac.id,${sampleClassCode},2005-08-15`,
    `Siti Rahmawati,260110220002,siti22002@mail.unpad.ac.id,${sampleClassCode},2004-11-03`,
  ]);
}

export function downloadDosenTemplateCsv() {
  triggerCsvDownload("template_impor_dosen_vikie.csv", [
    "nama_lengkap,nip_nidn,email,tanggal_lahir",
    "apt. Rina Wulandari M.Farm.,198504122015042001,rina.wulandari@mail.unpad.ac.id,1985-04-12",
    "Dr. apt. Hendra Kusuma,197909212008121002,hendra.kusuma@mail.unpad.ac.id,1979-09-21",
  ]);
}
