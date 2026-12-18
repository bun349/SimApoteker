import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ChevronDown, LogOut, Menu, Minus, Moon, Plus, Sun } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { signOut } from "@/api/auth";
import { homeFor } from "@/lib/roles";
import type { Role } from "@/types/auth";
import {
  FONT_SIZE_DEFAULT,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  useUiStore,
} from "@/store/uiStore";
import { cn } from "@/lib/utils";
import { DeadlineBell } from "./DeadlineBell";

export interface TopbarUser {
  name: string;
  idLabel?: string | null;
  roleLabel: string;
  role?: string;
  avatarUrl?: string | null;
}

function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function Topbar({ user }: { user?: TopbarUser }) {
  const {
    toggleSidebar,
    theme,
    toggleTheme,
    fontSize,
    increaseFontSize,
    decreaseFontSize,
    resetFontSize,
  } = useUiStore();
  const qc = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [fontMenuOpen, setFontMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fontMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!fontMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (fontMenuRef.current && !fontMenuRef.current.contains(e.target as Node)) {
        setFontMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFontMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [fontMenuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const logout = async () => {
    setMenuOpen(false);
    try {
      const keysToClear: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith("vikie_")) keysToClear.push(k);
      }
      for (const k of keysToClear) window.sessionStorage.removeItem(k);
    } catch {
      // Abaikan jika sessionStorage tidak tersedia
    }
    await signOut();
    qc.clear();
  };

  return (
    <header className="sticky top-0 z-50 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-line bg-white/95 pl-3 pr-4 backdrop-blur-sm lg:pl-3 lg:pr-6 print:hidden">
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-tour="topbar-sidebar-toggle"
          aria-label="Toggle Sidebar"
          onClick={toggleSidebar}
          className="grid h-10 w-10 place-items-center rounded-xl text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <Menu size={18} />
        </button>

        <Link
          to={
            user?.role === "mahasiswa" || user?.role === "dosen" || user?.role === "admin"
              ? homeFor(user.role as Role)
              : "/"
          }
          data-tour="topbar-brand"
          className="flex items-center gap-2.5"
        >
          <img
            src={theme === "dark" ? "/images/logo4.png" : "/images/logo3.png"}
            alt="Logo VIKIE"
            className="h-8 w-8 shrink-0 object-contain"
          />
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-navy-900">VIKIE</div>
            <div className="text-[11px] font-medium text-muted">Farmasi Unpad</div>
          </div>
        </Link>
      </div>

      <div className="flex items-center gap-2">
        {/* Toggle Mode Terang / Gelap */}
        <button
          type="button"
          data-tour="topbar-theme"
          onClick={toggleTheme}
          title={theme === "dark" ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
          aria-label={theme === "dark" ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
          className="grid h-10 w-10 place-items-center rounded-xl text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          {theme === "dark" ? <Sun size={19} className="text-gold-400" /> : <Moon size={19} />}
        </button>

        {/* Kontrol Ukuran Huruf (Popover Aa) */}
        <div ref={fontMenuRef} data-tour="topbar-font" className="relative">
          <button
            type="button"
            onClick={() => setFontMenuOpen((v) => !v)}
            title="Atur ukuran huruf"
            aria-label="Atur ukuran huruf"
            aria-expanded={fontMenuOpen}
            className={cn(
              "grid h-10 w-10 place-items-center rounded-xl text-sm font-bold tracking-tight transition",
              fontMenuOpen
                ? "bg-slate-100 text-navy-900"
                : "text-muted hover:bg-slate-100 hover:text-ink",
            )}
          >
            Aa
          </button>

          {fontMenuOpen && (
            <div
              role="dialog"
              aria-label="Pengaturan ukuran huruf"
              className="absolute right-0 top-full z-50 mt-2 flex items-center gap-2 rounded-2xl border border-line bg-white p-2 shadow-xl"
            >
              <button
                type="button"
                onClick={decreaseFontSize}
                disabled={fontSize <= FONT_SIZE_MIN}
                title="Perkecil ukuran huruf"
                aria-label="Perkecil ukuran huruf"
                className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-white text-ink transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Minus size={15} />
              </button>

              <button
                type="button"
                onClick={resetFontSize}
                title={`Reset ukuran huruf ke default (${FONT_SIZE_DEFAULT})`}
                aria-label={`Ukuran huruf ${fontSize}, klik untuk reset ke ${FONT_SIZE_DEFAULT}`}
                className="min-w-8 px-1 text-center text-sm font-semibold tabular-nums text-ink transition hover:text-navy-900"
              >
                {fontSize}
              </button>

              <button
                type="button"
                onClick={increaseFontSize}
                disabled={fontSize >= FONT_SIZE_MAX}
                title="Perbesar ukuran huruf"
                aria-label="Perbesar ukuran huruf"
                className="grid h-9 w-9 place-items-center rounded-xl bg-navy-900 text-white transition hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus size={15} />
              </button>
            </div>
          )}
        </div>

        {user?.role === "mahasiswa" && (
          <div data-tour="topbar-deadline">
            <DeadlineBell />
          </div>
        )}

        {user && (
          <div ref={menuRef} data-tour="topbar-user" className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-label="Menu akun pengguna"
              className={cn(
                "flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition",
                menuOpen ? "bg-slate-100" : "hover:bg-slate-100/80",
              )}
            >
              <div className="hidden text-right leading-tight sm:block">
                <div className="text-sm font-semibold text-ink">{user.name}</div>
                <div className="text-xs text-muted">{user.roleLabel}</div>
              </div>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gold-100 text-xs font-bold text-navy-900">
                {getInitials(user.name) || "U"}
              </span>
              <ChevronDown
                size={14}
                className={cn(
                  "hidden text-muted transition-transform sm:block",
                  menuOpen && "rotate-180 text-navy-900",
                )}
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-52 overflow-hidden rounded-2xl border border-line bg-white p-1.5 shadow-xl"
              >
                <div className="border-b border-line px-3 py-2 sm:hidden">
                  <p className="truncate text-xs font-semibold text-ink">{user.name}</p>
                  <p className="text-[11px] text-muted">{user.roleLabel}</p>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={logout}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-red-700 transition hover:bg-red-50"
                >
                  <LogOut size={15} className="shrink-0" />
                  <span>Keluar</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
