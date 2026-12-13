export interface MandiriTimerConfig {
  batas_waktu_aktif: boolean;
  maks_durasi_simulasi_menit: number;
  maks_durasi_dokumentasi_menit: number;
  penalti_aktif: boolean;
  penalti_overtime_simulasi: number;
  penalti_overtime_dokumentasi: number;
}

export const DEFAULT_MANDIRI_TIMER_CONFIG: MandiriTimerConfig = {
  batas_waktu_aktif: true,
  maks_durasi_simulasi_menit: 10,
  maks_durasi_dokumentasi_menit: 3,
  penalti_aktif: false,
  penalti_overtime_simulasi: 3,
  penalti_overtime_dokumentasi: 3,
};

export interface SessionTimerSnapshot {
  batasWaktuAktif: boolean;
  maksDurasiSimulasiMenit: number;
  maksDurasiDokumentasiMenit: number;
  penaltiOvertimeSimulasi: number;
  penaltiOvertimeDokumentasi: number;
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeMandiriTimerConfig(raw?: Partial<MandiriTimerConfig> | null): MandiriTimerConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_MANDIRI_TIMER_CONFIG };
  }
  return {
    batas_waktu_aktif:
      typeof raw.batas_waktu_aktif === "boolean"
        ? raw.batas_waktu_aktif
        : DEFAULT_MANDIRI_TIMER_CONFIG.batas_waktu_aktif,
    maks_durasi_simulasi_menit: clampInt(raw.maks_durasi_simulasi_menit, 10, 1, 60),
    maks_durasi_dokumentasi_menit: clampInt(raw.maks_durasi_dokumentasi_menit, 3, 1, 30),
    penalti_aktif:
      typeof raw.penalti_aktif === "boolean"
        ? raw.penalti_aktif
        : DEFAULT_MANDIRI_TIMER_CONFIG.penalti_aktif,
    penalti_overtime_simulasi: clampInt(raw.penalti_overtime_simulasi, 3, 0, 20),
    penalti_overtime_dokumentasi: clampInt(raw.penalti_overtime_dokumentasi, 3, 0, 20),
  };
}

export function loadMandiriTimerConfig(skenarioId: string): MandiriTimerConfig {
  if (!skenarioId || typeof window === "undefined") {
    return { ...DEFAULT_MANDIRI_TIMER_CONFIG };
  }
  try {
    const raw = window.sessionStorage.getItem(`vikie_mandiri_timer_${skenarioId}`);
    if (!raw) return { ...DEFAULT_MANDIRI_TIMER_CONFIG };
    return normalizeMandiriTimerConfig(JSON.parse(raw) as Partial<MandiriTimerConfig>);
  } catch {
    return { ...DEFAULT_MANDIRI_TIMER_CONFIG };
  }
}

export function saveMandiriTimerConfig(skenarioId: string, config: MandiriTimerConfig): void {
  if (!skenarioId || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      `vikie_mandiri_timer_${skenarioId}`,
      JSON.stringify(normalizeMandiriTimerConfig(config)),
    );
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

export function saveSessionTimerSnapshot(sessionId: string, snap: SessionTimerSnapshot): void {
  if (!sessionId || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`vikie_session_timer_${sessionId}`, JSON.stringify(snap));
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

export function loadSessionTimerSnapshot(sessionId: string): SessionTimerSnapshot | null {
  if (!sessionId || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`vikie_session_timer_${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionTimerSnapshot>;
    return {
      batasWaktuAktif: parsed.batasWaktuAktif !== false,
      maksDurasiSimulasiMenit: clampInt(parsed.maksDurasiSimulasiMenit, 10, 1, 60),
      maksDurasiDokumentasiMenit: clampInt(parsed.maksDurasiDokumentasiMenit, 3, 1, 30),
      penaltiOvertimeSimulasi: clampInt(parsed.penaltiOvertimeSimulasi, 3, 0, 20),
      penaltiOvertimeDokumentasi: clampInt(parsed.penaltiOvertimeDokumentasi, 3, 0, 20),
    };
  } catch {
    return null;
  }
}
