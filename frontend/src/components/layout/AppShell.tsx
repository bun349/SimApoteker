import { Outlet, useLocation } from "react-router";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { useAuthStore } from "@/store/authStore";
import { roleLabel } from "@/lib/roles"; // Pastikan path ini sesuai

export function AppShell() {
  const profile = useAuthStore((s) => s.profile);
  const { pathname } = useLocation();
  const isImmersiveSession = /^\/simulasi\/[^/]+\/sesi$/.test(pathname);
  
  return (
    <div className="flex min-h-screen flex-col">
      <Topbar
        user={profile ? {
          name: profile.nama_lengkap,          // Diperbarui dari fullName
          idLabel: profile.nomor_induk,        // Diperbarui dari identifier
          roleLabel: roleLabel[profile.peran], // Diperbarui dari role
          role: profile.peran,
          // avatarUrl: profile.avatarUrl -> Dihapus karena tidak ada di tabel pengguna
        } : undefined}
      />
      <div className="flex flex-1">
        {!isImmersiveSession && (
          <div className="print:hidden">
            <Sidebar />
          </div>
        )}
        <main
          className={
            isImmersiveSession
              ? "min-w-0 flex-1 px-4 py-4 lg:px-6 lg:py-5 print:p-0"
              : "min-w-0 flex-1 px-5 py-7 lg:px-10 print:p-0"
          }
        >
          <div key={pathname} className="animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}