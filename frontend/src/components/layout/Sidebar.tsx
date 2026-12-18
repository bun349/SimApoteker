import { useEffect } from "react";
import { NavLink, useLocation } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  BarChart3,
  BookOpen,
  BookOpenCheck,
  Building2,
  CalendarClock,
  FolderOpen,
  HelpCircle,
  History,
  LayoutDashboard,
  Library,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/store/uiStore";
import { useAuthStore } from "@/store/authStore";
import { fetchDosenReviewQueueApi } from "@/api/antrean";
import type { Role } from "@/types/auth";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  tourId?: string;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

const navByRole: Record<Role, NavGroup[]> = {
  mahasiswa: [
    {
      heading: "SIMULASI",
      items: [
        { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, tourId: "nav-mhs-dashboard" },
        { to: "/simulasi", label: "Katalog Kasus", icon: FolderOpen, tourId: "nav-mhs-simulasi" },
        { to: "/riwayat", label: "Riwayat Simulasi", icon: History, tourId: "nav-mhs-riwayat" },
        { to: "/panduan", label: "Panduan Evaluasi", icon: BookOpen, tourId: "nav-mhs-panduan" },
      ],
    },
    {
      heading: "AKUN",
      items: [
        { to: "/pengaturan", label: "Pengaturan", icon: Settings, tourId: "nav-mhs-pengaturan" },
      ],
    },
  ],
  dosen: [
    {
      heading: "Pengajaran",
      items: [
        { to: "/dosen", label: "Dashboard Dosen", icon: LayoutDashboard, end: true, tourId: "nav-dosen-dashboard" },
        { to: "/dosen/antrean", label: "Antrean Tinjauan", icon: BookOpenCheck, tourId: "nav-dosen-antrean" },
        { to: "/dosen/rekap", label: "Rekap Kelas", icon: BarChart3, tourId: "nav-dosen-rekap" },
        { to: "/dosen/kasus", label: "Bank Kasus", icon: Library, tourId: "nav-dosen-kasus" },
        { to: "/dosen/penugasan", label: "Penugasan Praktikum", icon: CalendarClock, tourId: "nav-dosen-penugasan" },
      ],
    },
    {
      heading: "Akun",
      items: [
        { to: "/dosen/pengaturan", label: "Pengaturan", icon: Settings, tourId: "nav-dosen-pengaturan" },
      ],
    },
  ],
  admin: [
    {
      heading: "Administrasi",
      items: [
        { to: "/admin", label: "Dashboard Admin", icon: LayoutDashboard, end: true, tourId: "nav-admin-dashboard" },
        { to: "/admin/pengguna", label: "Manajemen Pengguna", icon: Users, tourId: "nav-admin-pengguna" },
        { to: "/admin/kelas", label: "Kelas & Tahun Ajaran", icon: Building2, tourId: "nav-admin-kelas" },
        { to: "/admin/audit", label: "Log & Pemeliharaan", icon: Activity, tourId: "nav-admin-audit" },
      ],
    },
    {
      heading: "Akun",
      items: [
        { to: "/admin/pengaturan", label: "Pengaturan", icon: Settings, tourId: "nav-admin-pengaturan" },
      ],
    },
  ],
};

/** Petakan pathname aktif ke rute root menu Sidebar pemiliknya agar sub-halaman tersimpan per menu. */
function resolveNavSection(pathname: string, role: Role): string | null {
  if (pathname === "/bantuan" || pathname.startsWith("/bantuan/")) return "/bantuan";

  if (role === "mahasiswa") {
    if (pathname === "/") return "/";
    if (
      pathname === "/simulasi" ||
      pathname.startsWith("/simulasi/")
    ) {
      return "/simulasi";
    }
    if (
      pathname === "/riwayat" ||
      pathname.startsWith("/riwayat/") ||
      pathname === "/rapor" ||
      pathname.startsWith("/rapor/") ||
      pathname.startsWith("/dokumentasi/penilaian")
    ) {
      return "/riwayat";
    }
    if (
      pathname === "/panduan" ||
      pathname.startsWith("/panduan/") ||
      pathname === "/tata-tertib"
    ) {
      return "/panduan";
    }
    if (pathname === "/pengaturan" || pathname.startsWith("/pengaturan/")) {
      return "/pengaturan";
    }
    return null;
  }

  if (role === "dosen") {
    if (pathname === "/dosen") return "/dosen";
    if (
      pathname.startsWith("/dosen/antrean") ||
      pathname.startsWith("/dosen/tinjauan") ||
      pathname.startsWith("/dosen/rapor") ||
      pathname.startsWith("/dosen/dokumentasi/penilaian")
    ) {
      return "/dosen/antrean";
    }
    if (pathname.startsWith("/dosen/rekap") || pathname.startsWith("/dosen/kelas")) {
      return "/dosen/rekap";
    }
    if (pathname.startsWith("/dosen/kasus")) return "/dosen/kasus";
    if (pathname.startsWith("/dosen/penugasan")) return "/dosen/penugasan";
    if (pathname.startsWith("/dosen/pengaturan")) return "/dosen/pengaturan";
    return null;
  }

  if (role === "admin") {
    if (pathname === "/admin") return "/admin";
    if (pathname.startsWith("/admin/pengguna")) return "/admin/pengguna";
    if (pathname.startsWith("/admin/kelas")) return "/admin/kelas";
    if (pathname.startsWith("/admin/audit")) return "/admin/audit";
    if (pathname.startsWith("/admin/pengaturan")) return "/admin/pengaturan";
    return null;
  }

  return null;
}

function Item({
  to,
  label,
  icon: Icon,
  end,
  tourId,
  collapsed,
  badgeCount,
  isSectionActive,
  savedPath,
}: NavItem & {
  collapsed: boolean;
  badgeCount?: number;
  isSectionActive: boolean;
  savedPath?: string;
}) {
  // Jika menu tidak sedang aktif dan ada sub-halaman terakhir, arahkan ke sana.
  // Jika menu sedang aktif, klik kembali mengarah ke halaman utama menu tersebut.
  const targetTo = !isSectionActive && savedPath ? savedPath : to;

  return (
    <NavLink
      to={targetTo}
      end={end}
      data-tour={tourId}
      title={collapsed ? label : undefined}
      className={({ isActive }) => {
        const active = isSectionActive || isActive;
        return cn(
          "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-all duration-200",
          collapsed && "lg:justify-center lg:px-0",
          active
            ? "bg-navy-900 font-semibold text-white shadow-sm"
            : "font-medium text-muted hover:translate-x-0.5 hover:bg-slate-100 hover:text-ink",
        );
      }}
    >
      {({ isActive }) => {
        const active = isSectionActive || isActive;
        return (
          <>
            <Icon
              size={17}
              className={cn(
                "shrink-0 transition-transform duration-200 group-hover:scale-110",
                active ? "text-gold-400" : "text-muted group-hover:text-navy-900",
              )}
            />
            <span className={cn("flex-1 truncate", collapsed && "lg:hidden")}>{label}</span>
            {typeof badgeCount === "number" && badgeCount > 0 && (
              <span
                className={cn(
                  "grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold tabular-nums",
                  active ? "bg-gold-400 text-navy-900" : "bg-gold-100 text-amber-900",
                  collapsed && "lg:hidden",
                )}
              >
                {badgeCount}
              </span>
            )}
          </>
        );
      }}
    </NavLink>
  );
}

export function Sidebar() {
  const { collapsed, mobileOpen, setMobileOpen, lastSectionPaths, setSectionPath } = useUiStore();
  const { pathname, search, hash, state } = useLocation();
  const profile = useAuthStore((s) => s.profile);

  const role = profile?.peran || "mahasiswa";
  const navGroups = navByRole[role];
  // Tata Tertib yang dibuka dari luar Panduan (mis. brief kasus) dianggap milik bagian asalnya,
  // agar menu Panduan di sidebar tidak "mengingat" halaman ini.
  const tataTertibFrom =
    pathname === "/tata-tertib" ? (state as { from?: string } | null)?.from : undefined;
  const foreignTataTertib = Boolean(tataTertibFrom && !tataTertibFrom.startsWith("/panduan"));
  const activeSection = resolveNavSection(
    foreignTataTertib ? tataTertibFrom!.split("?")[0] : pathname,
    role,
  );

  useEffect(() => {
    if (activeSection && !foreignTataTertib) {
      setSectionPath(activeSection, `${pathname}${search}${hash}`);
    }
  }, [activeSection, foreignTataTertib, pathname, search, hash, setSectionPath]);

  const qAntreanCount = useQuery({
    queryKey: ["dosen", "antrean", "badge", profile?.id ?? "", profile?.auth_user_id ?? ""],
    queryFn: () =>
      fetchDosenReviewQueueApi({
        idDosen: profile!.id,
        authUserId: profile?.auth_user_id,
      }),
    enabled: role === "dosen" && Boolean(profile?.id),
    staleTime: 30_000,
  });
  const pendingReviewCount = qAntreanCount.data?.total_antrean ?? 0;

  useEffect(() => setMobileOpen(false), [pathname, setMobileOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setMobileOpen]);

  const headingClass = cn(
    "px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted/80",
    collapsed && "lg:hidden",
  );

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 top-16 z-30 bg-slate-900/25 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}

      <aside
        className={cn(
          "flex w-60 shrink-0 flex-col justify-between border-r border-line bg-white transition-all duration-200",
          "fixed bottom-0 left-0 top-16 z-40",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          "lg:sticky lg:bottom-auto lg:h-[calc(100vh-4rem)] lg:translate-x-0 lg:self-start",
          collapsed ? "lg:w-16" : "lg:w-60",
        )}
      >
        <div data-tour="sidebar-nav" className="overflow-y-auto overflow-x-hidden p-3">
          {navGroups.map((group, index) => (
            <div key={group.heading} className={cn(index > 0 && "mt-5 border-t border-line pt-4")}>
              <p className={headingClass}>{group.heading}</p>
              <nav className="mt-1 space-y-0.5">
                {group.items.map((item) => (
                  <Item
                    key={item.to}
                    {...item}
                    collapsed={collapsed}
                    badgeCount={item.to === "/dosen/antrean" ? pendingReviewCount : undefined}
                    isSectionActive={activeSection === item.to}
                    savedPath={lastSectionPaths[item.to]}
                  />
                ))}
              </nav>
            </div>
          ))}
        </div>

        <div className="border-t border-line px-3 py-3">
          <NavLink
            data-tour="nav-bantuan"
            to={activeSection !== "/bantuan" && lastSectionPaths["/bantuan"] ? lastSectionPaths["/bantuan"] : "/bantuan"}
            title={collapsed ? "Pusat Bantuan" : undefined}
            aria-label="Buka Pusat Bantuan dan FAQ"
            className={({ isActive }) =>
              cn(
                "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200",
                collapsed && "lg:justify-center lg:px-0",
                isActive
                  ? "bg-navy-900 text-white shadow-sm"
                  : "text-muted hover:translate-x-0.5 hover:bg-slate-100 hover:text-ink",
              )
            }
          >
            {({ isActive }) => (
              <>
                <HelpCircle
                  size={17}
                  className={cn(
                    "shrink-0 transition-transform duration-200 group-hover:scale-110",
                    isActive ? "text-gold-400" : "text-muted group-hover:text-navy-900",
                  )}
                />
                <span className={cn("flex-1 truncate", collapsed && "lg:hidden")}>
                  Bantuan
                </span>
              </>
            )}
          </NavLink>
        </div>
      </aside>
    </>
  );
}
