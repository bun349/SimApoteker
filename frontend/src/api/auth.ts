import { supabase } from "@/lib/supabase";
import type { Profile } from "@/types/auth";

// Hanya menerima email dengan akhiran persis @mail.unpad.ac.id
export const isUnpadEmail = (email: string) =>
  /^[^\s@]+@mail\.unpad\.ac\.id$/i.test(email.trim());

export async function signIn(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) {
    if (/invalid login credentials/i.test(error.message))
      throw new Error("Email atau kata sandi salah.");
    if (/email not confirmed/i.test(error.message))
      throw new Error("Email belum diverifikasi. Hubungi Admin Program Studi.");
    if (/rate limit|too many/i.test(error.message))
      throw new Error("Terlalu banyak percobaan. Coba lagi beberapa menit lagi.");
    throw new Error("Gagal masuk. Periksa koneksi Anda lalu coba lagi.");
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
  if (profile.peran === "mahasiswa") {
    if (!profile.id_kelas) return [];
    const { data } = await supabase
      .from("kelas")
      .select("nama_kelas, kode_kelas")
      .eq("id", profile.id_kelas)
      .maybeSingle();
    if (!data?.nama_kelas) return [];
    return [data.kode_kelas ? `${data.nama_kelas} (${data.kode_kelas})` : data.nama_kelas];
  }

  if (profile.peran === "dosen") {
    const classNames = new Map<string, string>();
    const { data } = await supabase
      .from("kelas")
      .select("id, nama_kelas, kode_kelas")
      .eq("id_dosen", profile.id)
      .order("nama_kelas", { ascending: true });
    for (const k of (data || []) as Array<{ id?: string; nama_kelas?: string; kode_kelas?: string }>) {
      if (k.id && k.nama_kelas) {
        classNames.set(
          String(k.id),
          k.kode_kelas ? `${k.nama_kelas} (${k.kode_kelas})` : String(k.nama_kelas),
        );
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
          .select("id, nama_kelas, kode_kelas")
          .in("id", extraIds);
        for (const k of (extraKelas || []) as Array<{ id?: string; nama_kelas?: string; kode_kelas?: string }>) {
          if (k.id && k.nama_kelas) {
            classNames.set(
              String(k.id),
              k.kode_kelas ? `${k.nama_kelas} (${k.kode_kelas})` : String(k.nama_kelas),
            );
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