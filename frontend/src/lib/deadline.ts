import type { PatientCase } from "@/types/simulation";
import { formatDeadline } from "./utils";

export type DeadlineUrgency = "overdue" | "critical" | "warning" | "normal";

export interface DeadlineInfo {
  urgency: DeadlineUrgency;
  remainingLabel: string;
  formattedDate: string;
  diffMs: number;
}

export interface UpcomingDeadlineItem {
  caseItem: PatientCase;
  info: DeadlineInfo;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function getDeadlineInfo(iso: string, nowMs = Date.now()): DeadlineInfo {
  const targetMs = new Date(iso).getTime();
  const formattedDate = Number.isNaN(targetMs) ? iso : formatDeadline(iso);

  if (Number.isNaN(targetMs)) {
    return {
      urgency: "normal",
      remainingLabel: formattedDate,
      formattedDate,
      diffMs: Number.POSITIVE_INFINITY,
    };
  }

  const diffMs = targetMs - nowMs;

  if (diffMs <= 0) {
    return {
      urgency: "overdue",
      remainingLabel: "Tenggat terlewat",
      formattedDate,
      diffMs,
    };
  }

  if (diffMs < DAY_MS) {
    const hours = Math.floor(diffMs / HOUR_MS);
    const remainingLabel =
      hours < 1
        ? `Berakhir dalam ${Math.max(1, Math.ceil(diffMs / 60_000))} menit`
        : `Berakhir dalam ${hours} jam`;

    return {
      urgency: "critical",
      remainingLabel,
      formattedDate,
      diffMs,
    };
  }

  if (diffMs <= 3 * DAY_MS) {
    const days = Math.ceil(diffMs / DAY_MS);
    const remainingLabel = days <= 1 ? "Berakhir besok" : `Berakhir dalam ${days} hari`;
    return {
      urgency: "warning",
      remainingLabel,
      formattedDate,
      diffMs,
    };
  }

  return {
    urgency: "normal",
    remainingLabel: formattedDate,
    formattedDate,
    diffMs,
  };
}

/**
 * Mengambil daftar tugas praktikum yang belum dikerjakan dan mendekati tenggat
 * (default: dalam 72 jam / H-3 ke depan), diurutkan dari yang paling dekat.
 */
export function getUpcomingDeadlines(
  cases: PatientCase[],
  completedPracticumIds: string[] = [],
  windowHours = 72,
  nowMs = Date.now(),
): UpcomingDeadlineItem[] {
  const completedSet = new Set(completedPracticumIds);
  const maxMs = windowHours * HOUR_MS;

  return cases
    .filter((c) => {
      if (!c.modes.includes("praktikum")) return false;
      if (!c.deadline) return false;
      if (c.isPracticumCompleted || completedSet.has(c.id)) return false;
      return true;
    })
    .map((caseItem) => ({
      caseItem,
      info: getDeadlineInfo(caseItem.deadline!, nowMs),
    }))
    .filter(({ info }) => info.diffMs > 0 && info.diffMs <= maxMs)
    .sort((a, b) => a.info.diffMs - b.info.diffMs);
}
