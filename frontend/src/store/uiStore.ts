import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeMode = "light" | "dark";

export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 22;
export const FONT_SIZE_STEP = 1;
export const FONT_SIZE_DEFAULT = 16;

const BASE_TEXT_REM: Record<string, number> = {
  "--text-xs": 0.75,
  "--text-sm": 0.875,
  "--text-base": 1,
  "--text-lg": 1.125,
  "--text-xl": 1.25,
  "--text-2xl": 1.5,
  "--text-3xl": 1.875,
  "--text-4xl": 2.25,
};

function clampFontSize(value: number): number {
  if (!Number.isFinite(value)) return FONT_SIZE_DEFAULT;
  const rounded = Math.round(value / FONT_SIZE_STEP) * FONT_SIZE_STEP;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, rounded));
}

export function applyUiPreferences(theme: ThemeMode, fontSize: number) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;

  // Pastikan html font-size tetap default (16px) agar layout, padding, dan kartu tidak ikut membesar/mengecil
  root.style.fontSize = "";

  const clamped = clampFontSize(fontSize);
  const ratio = clamped / FONT_SIZE_DEFAULT;

  for (const [varName, baseRem] of Object.entries(BASE_TEXT_REM)) {
    if (clamped === FONT_SIZE_DEFAULT) {
      root.style.removeProperty(varName);
    } else {
      root.style.setProperty(varName, `${(baseRem * ratio).toFixed(4)}rem`);
    }
  }

  if (document.body) {
    if (clamped === FONT_SIZE_DEFAULT) {
      document.body.style.fontSize = "";
    } else {
      document.body.style.fontSize = `${clamped}px`;
    }
  }

  const faviconHref = theme === "dark" ? "/images/logo4.png" : "/images/logo3.png";
  document
    .querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]')
    .forEach((link) => {
      if (link.getAttribute("href") !== faviconHref) {
        link.setAttribute("href", faviconHref);
      }
    });
}

interface UiState {
  collapsed: boolean;   // desktop: true = rail ikon
  mobileOpen: boolean;  // mobile: true = drawer terbuka
  tourRequestId: number;
  theme: ThemeMode;
  fontSize: number;     // ukuran huruf dasar dalam px (12..22, default 16)
  lastSectionPaths: Record<string, string>;
  toggleSidebar: () => void;
  setMobileOpen: (v: boolean) => void;
  requestTourStart: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setFontSize: (size: number) => void;
  increaseFontSize: () => void;
  decreaseFontSize: () => void;
  resetFontSize: () => void;
  setSectionPath: (section: string, fullPath: string) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      collapsed: false,
      mobileOpen: false,
      tourRequestId: 0,
      theme: "light",
      fontSize: FONT_SIZE_DEFAULT,
      lastSectionPaths: {},
      toggleSidebar: () => {
        const isDesktop = window.matchMedia("(min-width: 1024px)").matches;
        if (isDesktop) set({ collapsed: !get().collapsed });
        else set({ mobileOpen: !get().mobileOpen });
      },
      setMobileOpen: (v) => set({ mobileOpen: v }),
      requestTourStart: () => set((s) => ({ tourRequestId: s.tourRequestId + 1, mobileOpen: false })),
      setTheme: (theme) => {
        applyUiPreferences(theme, get().fontSize);
        set({ theme });
      },
      toggleTheme: () => {
        const next: ThemeMode = get().theme === "dark" ? "light" : "dark";
        applyUiPreferences(next, get().fontSize);
        set({ theme: next });
      },
      setFontSize: (size) => {
        const next = clampFontSize(size);
        applyUiPreferences(get().theme, next);
        set({ fontSize: next });
      },
      increaseFontSize: () => {
        const next = clampFontSize(get().fontSize + FONT_SIZE_STEP);
        applyUiPreferences(get().theme, next);
        set({ fontSize: next });
      },
      decreaseFontSize: () => {
        const next = clampFontSize(get().fontSize - FONT_SIZE_STEP);
        applyUiPreferences(get().theme, next);
        set({ fontSize: next });
      },
      resetFontSize: () => {
        applyUiPreferences(get().theme, FONT_SIZE_DEFAULT);
        set({ fontSize: FONT_SIZE_DEFAULT });
      },
      setSectionPath: (section, fullPath) =>
        set((s) =>
          s.lastSectionPaths[section] === fullPath
            ? s
            : { lastSectionPaths: { ...s.lastSectionPaths, [section]: fullPath } },
        ),
    }),
    {
      name: "ui-store",
      partialize: (s) => ({
        collapsed: s.collapsed,
        theme: s.theme,
        fontSize: s.fontSize,
      }), // mobileOpen & tourRequestId tidak disimpan
      onRehydrateStorage: () => (state) => {
        if (state) {
          const validSize =
            typeof state.fontSize === "number" &&
            state.fontSize >= FONT_SIZE_MIN &&
            state.fontSize <= FONT_SIZE_MAX
              ? state.fontSize
              : FONT_SIZE_DEFAULT;
          state.fontSize = validSize;
          applyUiPreferences(state.theme ?? "light", validSize);
        }
      },
    },
  ),
);

if (typeof document !== "undefined") {
  const s = useUiStore.getState();
  applyUiPreferences(s.theme, s.fontSize);
}
