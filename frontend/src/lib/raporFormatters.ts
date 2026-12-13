/**
 * Penerjemah teks penjelasan & status rapor ke bahasa Indonesia yang sederhana,
 * umum, dan mudah dipahami oleh mahasiswa maupun dosen (tanpa istilah teknis sistem).
 */

export function formatPlainReviewReason(raw: string | null | undefined): string {
  const text = (raw || "").trim();
  if (!text) return "";

  // 1. Kasus gagal verifikasi Lapis 1-3 pada butir kritis (seperti di tangkapan layar)
  const kritisMatch = text.match(/butir kritis\s+([A-Z0-9-]+)\s*\(([^)]+)\)/i);
  if (
    kritisMatch &&
    /lapis\s*1|ambigu_kritis|verifikasi|rentang\s*0/i.test(text)
  ) {
    return `Poin penting ${kritisMatch[1]} (${kritisMatch[2]}) perlu diperiksa langsung oleh dosen karena sistem belum bisa memastikan buktinya di percakapan.`;
  }

  // 2. Kasus gangguan audio / ASR pada butir kritis
  if (kritisMatch && /asr|audio|suara/i.test(text)) {
    return `Poin penting ${kritisMatch[1]} (${kritisMatch[2]}) perlu diperiksa dosen karena sebagian rekaman suara kurang jelas.`;
  }

  // 3. Kasus butir kritis ambigu
  if (kritisMatch && /ambigu/i.test(text)) {
    return `Poin penting ${kritisMatch[1]} (${kritisMatch[2]}) perlu diperiksa dosen karena penyampaiannya masih kurang jelas.`;
  }

  // 4. Kasus borderline
  const borderMatch = text.match(/borderline\s*([0-9.,]+)/i);
  if (borderMatch || /borderline/i.test(text)) {
    const scorePart = borderMatch ? ` (${Math.round(Number(borderMatch[1].replace(",", ".")))})` : "";
    return `Nilai sementara${scorePart} berada di sekitar batas kelulusan sehingga perlu dipastikan oleh dosen.`;
  }

  // 5. Kasus selisih ekstrem antar dimensi
  const diffMatch = text.match(/komunikasi\s*\((\d+)\).*konten klinis\s*\((\d+)\)/i);
  if (diffMatch && /selisih ekstrem/i.test(text)) {
    return `Terdapat perbedaan nilai yang cukup jauh antara Komunikasi (${diffMatch[1]}) dan Konten Klinis (${diffMatch[2]}) sehingga perlu diperiksa dosen.`;
  }

  // 6. Kasus kesalahan kritis
  const kkMatch = text.match(/Terdeteksi Kesalahan Kritis\s+([A-Z0-9-]+)\s*:\s*(.+)/i);
  if (kkMatch) {
    return `Terdapat catatan kesalahan kritis (${kkMatch[2].trim()}) yang perlu diperiksa oleh dosen.`;
  }

  // 7. Kasus proporsi butir ambigu > 25%
  if (/25%|butir klinis memiliki makna ambigu/i.test(text)) {
    return "Cukup banyak poin klinis yang penyampaiannya belum jelas sehingga perlu diperiksa oleh dosen.";
  }

  // 8. Sanitasi umum terhadap istilah teknis yang mungkin tersisa
  return sanitizeTechnicalText(text);
}

export function formatPlainItemReason(
  raw: string | null | undefined,
  options?: {
    status?: string;
    kutipanDitolak?: boolean;
  },
): string {
  const text = (raw || "").trim();
  const status = (options?.status || "").toLowerCase();

  if (options?.kutipanDitolak || /lapis\s*1|anti-halusinasi|ambigu_kritis/i.test(text)) {
    if (status === "ambigu_kritis") {
      return "Sistem belum dapat memastikan bagian percakapan yang menunjukkan poin ini, sehingga perlu diperiksa langsung oleh dosen.";
    }
    return "Poin ini belum ditemukan secara jelas pada percakapan Anda.";
  }

  if (status === "rentang_asr" || /toleransi asr|kegagalan pengenalan suara/i.test(text)) {
    if (status === "rentang_asr") {
      return "Sebagian rekaman suara kurang jelas sehingga poin penting ini perlu diperiksa langsung oleh dosen.";
    }
    return "Poin ini belum dapat dinilai karena beberapa rekaman suara kurang jelas tertangkap sistem.";
  }

  if (/di luar jendela pembukaan/i.test(text)) {
    return "Belum ditemukan bukti yang jelas pada bagian awal percakapan.";
  }

  if (/di luar jendela respons informasi kunci/i.test(text)) {
    return "Belum ditemukan tanggapan yang sesuai saat pasien menyampaikan informasi tersebut.";
  }

  if (/di luar jendela respons isyarat emosi/i.test(text)) {
    return "Belum ditemukan tanggapan empatik yang sesuai saat pasien menyampaikan kekhawatirannya.";
  }

  if (/di luar giliran edukasi obat/i.test(text)) {
    return "Belum ditemukan bukti yang jelas pada bagian penjelasan obat.";
  }

  if (/turunkan_parsial/i.test(text)) {
    return "Nilai poin ini hanya dihitung sebagian karena ada kesalahan kritis terkait.";
  }

  if (/dikeluarkan dari pembagi/i.test(text)) {
    return "Poin ini tidak dimasukkan ke perhitungan nilai karena penyampaiannya belum jelas atau tidak berlaku.";
  }

  if (/tidak berlaku kondisional/i.test(text)) {
    return "Poin ini tidak berlaku pada alur kasus ini.";
  }

  return sanitizeTechnicalText(text);
}

export function sanitizeTechnicalText(raw: string): string {
  return raw
    .replace(/\s*\(gagal validasi Lapis 1[–-]3[^)]*\)/gi, "")
    .replace(/\s*\(diubah menjadi ambigu_kritis[^)]*\)/gi, "")
    .replace(/\s*\(dihitung sebagai rentang 0[–-]1\)/gi, "")
    .replace(/\s*\(toleransi ASR aktif\)/gi, "")
    .replace(/\s*\(ditolak\)/gi, "")
    .replace(/\bTool A\b/g, "Membangun Koneksi")
    .replace(/\bTool B\b/g, "Perspektif Pasien")
    .replace(/\bTool C\b/g, "Respons Empatik")
    .replace(/\bTool D\b/g, "Edukasi Kolaboratif")
    .replace(/\bTool E\b/g, "Komunikasi Efektif")
    .replace(/;\s*berdasar data terbatas/gi, "")
    .replace(/\s*\(berdasar data terbatas\)/gi, "")
    .replace(/\bambigu_kritis\b/gi, "perlu pemeriksaan dosen")
    .replace(/\brentang_asr\b/gi, "perlu pemeriksaan dosen")
    .replace(/\bturunkan_parsial\b/gi, "dihitung sebagian")
    .replace(/\bjendela pembukaan\b/gi, "awal percakapan")
    .replace(/\bjendela respons\b/gi, "tanggapan terhadap pasien")
    .replace(/\bASR\b/g, "rekaman suara")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatClinicalStatusLabel(status: string): string {
  switch (status) {
    case "terpenuhi":
      return "Terpenuhi";
    case "parsial":
      return "Sebagian";
    case "ambigu_kritis":
    case "rentang_asr":
      return "Perlu Diperiksa Dosen";
    case "tidak_dapat_dinilai":
      return "Belum Dapat Dinilai";
    case "diabaikan":
      return "Tidak Berlaku";
    case "ditolak":
    case "terlewat":
    default:
      return "Belum Terpenuhi";
  }
}

export function formatPactStatusLabel(status: string): string {
  switch (status) {
    case "terpenuhi":
      return "Terpenuhi";
    case "parsial":
      return "Sebagian";
    case "ditolak":
    case "tidak_terpenuhi":
    default:
      return "Belum Terpenuhi";
  }
}

export function formatPactLevelLabel(label: string | null | undefined, score: number | null): string {
  const norm = (label || "").trim().toLowerCase();
  if (norm === "proficient") return "Sangat Baik";
  if (norm === "capable") return "Baik";
  if (norm === "adequate") return "Cukup";
  if (norm === "needs improvement") return "Perlu Ditingkatkan";
  if (norm === "unsatisfactory") return "Kurang";
  if (norm && norm !== "tidak dapat dinilai") return label!;
  if (score === null) return "Belum Dinilai";
  if (score >= 87.5) return "Sangat Baik";
  if (score >= 62.5) return "Baik";
  if (score >= 37.5) return "Cukup";
  if (score >= 12.5) return "Perlu Ditingkatkan";
  return "Kurang";
}
