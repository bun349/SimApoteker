import { supabase } from "@/lib/supabase";
import type { Profile } from "@/types/auth";

// Hanya menerima email dengan akhiran persis @mail.unpad.ac.id (wajib untuk mahasiswa & dosen)
export const isUnpadEmail = (email: string) =>
  /^[^\s@]+@mail\.unpad\.ac\.id$/i.test(email.trim());

// Format email dasar yang valid (diizinkan untuk akun admin lintas domain)
export const isValidEmail = (email: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export async function signIn(email: string, password: string) {
  const cleanEmail = email.trim().toLowerCase();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });
  if (error) {
    const code = String((error as { code?: string }).code || "").toLowerCase();
    const msg = error.message || "";
    if (code === "user_banned" || /user is banned|banned|disabled|inactive|nonaktif/i.test(msg)) {
      throw new Error("Akun Anda sudah dinonaktifkan. Hubungi Admin untuk mengaktifkan kembali.");
    }
    if (/invalid login credentials/i.test(msg)) {
      throw new Error("Email atau password salah.");
    }
    if (/email not confirmed/i.test(msg)) {
      throw new Error("Email belum diverifikasi. Hubungi Admin.");
    }
    if (/rate limit|too many/i.test(msg)) {
      throw new Error("Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.");
    }
    throw new Error("Gagal masuk. Periksa koneksi internet Anda lalu coba lagi.");
  }

  // Periksa status aktif & kebijakan domain email berdasarkan peran
  // (mahasiswa & dosen wajib @mail.unpad.ac.id; admin boleh domain apa saja)
  if (data.user?.id) {
    const { data: prof } = await supabase
      .from("pengguna")
      .select("is_active, peran")
      .eq("auth_user_id", data.user.id)
      .maybeSingle();

    if (prof && prof.is_active === false) {
      await supabase.auth.signOut();
      throw new Error("Akun Anda sudah dinonaktifkan. Hubungi Admin untuk mengaktifkan kembali.");
    }

    const role = String(prof?.peran || "").trim().toLowerCase();
    if (role !== "admin" && !isUnpadEmail(cleanEmail)) {
      await supabase.auth.signOut();
      throw new Error(
        "Akun mahasiswa dan dosen wajib menggunakan email @mail.unpad.ac.id.",
      );
    }
  }
}

export async function sendPasswordReset(email: string) {
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (error) throw new Error("Gagal mengirim tautan reset. Coba lagi nanti.");
}

export const signOut = () => supabase.auth.signOut();

export async function fetchProfile(authUserId: string): Promise<Profile> {
  const { data, error } = await supabase
    .from("pengguna")
    .select(
      "id, auth_user_id, nama_lengkap, peran, nomor_induk, email, id_kelas, tanggal_lahir, must_change_password, is_active, created_at",
    )
    .eq("auth_user_id", authUserId)
    .single();

  if (error) throw error;
  return data as Profile;
}

export async function completeFirstPasswordChange(
  profileId: string,
  newPassword: string,
): Promise<void> {
  const { error: updateErr } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (updateErr) {
    if (/same password|different from the old password/i.test(updateErr.message)) {
      throw new Error("Kata sandi baru tidak boleh sama dengan kata sandi default sebelumnya.");
    }
    if (/at least|weak|short/i.test(updateErr.message)) {
      throw new Error("Kata sandi baru terlalu lemah. Gunakan minimal 8 karakter.");
    }
    throw new Error(updateErr.message || "Gagal memperbarui kata sandi.");
  }

  const { error: profErr } = await supabase
    .from("pengguna")
    .update({ must_change_password: false })
    .eq("id", profileId);

  if (profErr) {
    throw new Error("Kata sandi berubah, namun status profil gagal diperbarui. Muat ulang halaman.");
  }
}

export async function changePassword(
  email: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  // 1. Verifikasi kata sandi saat ini terlebih dahulu
  const { error: verifyErr } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password: currentPassword,
  });

  if (verifyErr) {
    if (/invalid login credentials/i.test(verifyErr.message)) {
      throw new Error("Kata sandi saat ini tidak sesuai.");
    }
    throw new Error("Gagal memverifikasi kata sandi saat ini. Coba lagi.");
  }

  // 2. Perbarui kata sandi melalui Supabase Auth
  const { error: updateErr } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (updateErr) {
    if (/same password|different from the old password/i.test(updateErr.message)) {
      throw new Error("Kata sandi baru tidak boleh sama dengan kata sandi sebelumnya.");
    }
    if (/at least|weak|short/i.test(updateErr.message)) {
      throw new Error("Kata sandi baru terlalu lemah. Gunakan minimal 8 karakter.");
    }
    throw new Error(updateErr.message || "Gagal memperbarui kata sandi.");
  }
}

export async function fetchAccountClasses(profile: Profile): Promise<string[]> {
  const formatClassLabel = (k: {
    nama_kelas?: string;
    kode_kelas?: string;
    status?: string | null;
    is_active?: boolean | null;
  }) => {
    const base = k.kode_kelas ? `${k.nama_kelas} (${k.kode_kelas})` : String(k.nama_kelas || "");
    const archived =
      String(k.status || "").toLowerCase() === "arsip" || k.is_active === false;
    return archived ? `${base} · Arsip` : base;
  };

  if (profile.peran === "mahasiswa") {
    if (!profile.id_kelas) return [];
    const { data } = await supabase
      .from("kelas")
      .select("nama_kelas, kode_kelas, status, is_active")
      .eq("id", profile.id_kelas)
      .maybeSingle();
    if (!data?.nama_kelas) return [];
    return [formatClassLabel(data)];
  }

  if (profile.peran === "dosen") {
    const classNames = new Map<string, string>();
    const { data } = await supabase
      .from("kelas")
      .select("id, nama_kelas, kode_kelas, status, is_active")
      .eq("id_dosen", profile.id)
      .order("nama_kelas", { ascending: true });
    for (const k of (data || []) as Array<{
      id?: string;
      nama_kelas?: string;
      kode_kelas?: string;
      status?: string | null;
      is_active?: boolean | null;
    }>) {
      if (k.id && k.nama_kelas) {
        classNames.set(String(k.id), formatClassLabel(k));
      }
    }
    try {
      const { data: dk } = await supabase
        .from("dosen_kelas")
        .select("id_kelas")
        .eq("id_dosen", profile.id);
      const extraIds = Array.from(
        new Set(
          ((dk || []) as Array<{ id_kelas?: string }>)
            .map((r) => String(r.id_kelas || ""))
            .filter((id) => id && !classNames.has(id)),
        ),
      );
      if (extraIds.length > 0) {
        const { data: extraKelas } = await supabase
          .from("kelas")
          .select("id, nama_kelas, kode_kelas, status, is_active")
          .in("id", extraIds);
        for (const k of (extraKelas || []) as Array<{
          id?: string;
          nama_kelas?: string;
          kode_kelas?: string;
          status?: string | null;
          is_active?: boolean | null;
        }>) {
          if (k.id && k.nama_kelas) {
            classNames.set(String(k.id), formatClassLabel(k));
          }
        }
      }
    } catch {
      // Abaikan jika dosen_kelas tidak dapat dibaca
    }
    return Array.from(classNames.values()).sort((a, b) => a.localeCompare(b));
  }

  return [];
}