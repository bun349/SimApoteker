import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeMode = "light" | "dark";

export const UI_SCALE_MIN = 80;
export const UI_SCALE_MAX = 120;
export const UI_SCALE_STEP = 5;
export const UI_SCALE_DEFAULT = 100;
const BASE_FONT_PX = 16;

function clampScale(value: number): number {
  const rounded = Math.round(value / UI_SCALE_STEP) * UI_SCALE_STEP;
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, rounded));
}

export function applyUiPreferences(theme: ThemeMode, uiScale: number) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  root.style.fontSize = `${(clampScale(uiScale) / 100) * BASE_FONT_PX}px`;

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
  uiScale: number;      // persentase skala tampilan (80..120, default 100)
  toggleSidebar: () => void;
  setMobileOpen: (v: boolean) => void;
  requestTourStart: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setUiScale: (scale: number) => void;
  increaseScale: () => void;
  decreaseScale: () => void;
  resetScale: () => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      collapsed: false,
      mobileOpen: false,
      tourRequestId: 0,
      theme: "light",
      uiScale: UI_SCALE_DEFAULT,
      toggleSidebar: () => {
        const isDesktop = window.matchMedia("(min-width: 1024px)").matches;
        if (isDesktop) set({ collapsed: !get().collapsed });
        else set({ mobileOpen: !get().mobileOpen });
      },
      setMobileOpen: (v) => set({ mobileOpen: v }),
      requestTourStart: () => set((s) => ({ tourRequestId: s.tourRequestId + 1, mobileOpen: false })),
      setTheme: (theme) => {
        applyUiPreferences(theme, get().uiScale);
        set({ theme });
      },
      toggleTheme: () => {
        const next: ThemeMode = get().theme === "dark" ? "light" : "dark";
        applyUiPreferences(next, get().uiScale);
        set({ theme: next });
      },
      setUiScale: (scale) => {
        const next = clampScale(scale);
        applyUiPreferences(get().theme, next);
        set({ uiScale: next });
      },
      increaseScale: () => {
        const next = clampScale(get().uiScale + UI_SCALE_STEP);
        applyUiPreferences(get().theme, next);
        set({ uiScale: next });
      },
      decreaseScale: () => {
        const next = clampScale(get().uiScale - UI_SCALE_STEP);
        applyUiPreferences(get().theme, next);
        set({ uiScale: next });
      },
      resetScale: () => {
        applyUiPreferences(get().theme, UI_SCALE_DEFAULT);
        set({ uiScale: UI_SCALE_DEFAULT });
      },
    }),
    {
      name: "ui-store",
      partialize: (s) => ({
        collapsed: s.collapsed,
        theme: s.theme,
        uiScale: s.uiScale,
      }), // mobileOpen & tourRequestId tidak disimpan
      onRehydrateStorage: () => (state) => {
        if (state) {
          applyUiPreferences(state.theme ?? "light", state.uiScale ?? UI_SCALE_DEFAULT);
        }
      },
    },
  ),
);

if (typeof document !== "undefined") {
  const s = useUiStore.getState();
  applyUiPreferences(s.theme, s.uiScale);
}
