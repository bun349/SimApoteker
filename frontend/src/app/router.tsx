import { createBrowserRouter, Outlet } from "react-router";
import { AppShell } from "@/components/layout/AppShell";
import { InteractiveTour } from "@/components/tour/InteractiveTour";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { RequireRole } from "@/components/auth/RequireRole";
import LoginPage from "@/pages/LoginPage";
import DashboardPage from "@/pages/DashboardPage";
import MandiriCatalogPage from "@/pages/MandiriCatalogPage";
import CaseBriefPage from "@/pages/CaseBriefPage";
import SessionPage from "@/pages/SessionPage";
import DocumentationPage from "@/pages/DocumentationPage";
import DocumentationEvaluationPage from "@/pages/DocumentationEvaluationPage";
import RaporPage from "@/pages/RaporPage";
import RiwayatSimulasiPage from "@/pages/RiwayatSimulasiPage";
import BankKasusPage from "@/pages/dosen/BankKasusPage";
import ScenarioWizardPage from "@/pages/dosen/ScenarioWizardPage";
import DetailKasusPage from "@/pages/dosen/DetailKasusPage";
import PenugasanPage from "@/pages/dosen/PenugasanPage";
import RekapKelasPage from "@/pages/dosen/RekapKelasPage";
import AntreanTinjauanPage from "@/pages/dosen/AntreanTinjauanPage";
import DosenRaporReviewPage from "@/pages/dosen/DosenRaporReviewPage";
import DosenDashboardPage from "@/pages/dosen/DosenDashboardPage";
import AccountSettingsPage from "@/pages/AccountSettingsPage";
import ForceChangePasswordPage from "@/pages/ForceChangePasswordPage";
import ResetPasswordPage from "@/pages/ResetPasswordPage";
import TataTertibPage from "@/pages/TataTertibPage";
import PanduanEvaluasiPage from "@/pages/PanduanEvaluasiPage";
import HelpCenterPage from "@/pages/HelpCenterPage";
import NotFoundPage from "@/pages/NotFoundPage";
import AdminDashboardPage from "@/pages/admin/AdminDashboardPage";
import AdminUsersPage from "@/pages/admin/AdminUsersPage";
import AdminClassesPage from "@/pages/admin/AdminClassesPage";
import AdminAuditPage from "@/pages/admin/AdminAuditPage";

function RootTourLayout() {
  return (
    <>
      <Outlet />
      <InteractiveTour />
    </>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootTourLayout />,
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/reset-password", element: <ResetPasswordPage /> },
      {
        element: <RequireAuth />,
    children: [
      { path: "ganti-password", element: <ForceChangePasswordPage /> },
      {
        element: <AppShell />,
        children: [
          { path: "bantuan", element: <HelpCenterPage /> },
          { path: "panduan", element: <PanduanEvaluasiPage /> },
          // ===== Mahasiswa =====
          {
            element: <RequireRole allow={["mahasiswa"]} />,
            children: [
              { index: true, element: <DashboardPage /> },
              // Mengubah path 'mandiri' menjadi 'simulasi' agar selaras dengan menu Sidebar
              { path: "simulasi", element: <MandiriCatalogPage /> },
              { path: "simulasi/:id", element: <CaseBriefPage /> },
              { path: "simulasi/:id/sesi", element: <SessionPage /> },
              { path: "dokumentasi", element: <DocumentationPage /> },
              { path: "dokumentasi/penilaian", element: <DocumentationEvaluationPage /> },
              { path: "rapor", element: <RaporPage /> },
              { path: "rapor/:sessionId", element: <RaporPage /> },
              { path: "riwayat", element: <RiwayatSimulasiPage /> },
              { path: "tata-tertib", element: <TataTertibPage /> },
              { path: "pengaturan", element: <AccountSettingsPage /> },
            ],
          },
          // ===== Dosen =====
          {
            element: <RequireRole allow={["dosen"]} />,
            children: [
              { path: "dosen", element: <DosenDashboardPage /> },
              { path: "dosen/antrean", element: <AntreanTinjauanPage /> },
              { path: "dosen/tinjauan", element: <AntreanTinjauanPage /> },
              { path: "dosen/rekap", element: <RekapKelasPage /> },
              { path: "dosen/kelas", element: <RekapKelasPage /> },
              { path: "dosen/rapor", element: <DosenRaporReviewPage /> },
              { path: "dosen/rapor/:sessionId", element: <DosenRaporReviewPage /> },
              { path: "dosen/dokumentasi/penilaian", element: <DocumentationEvaluationPage /> },
              { path: "dosen/kasus", element: <BankKasusPage /> },
              { path: "dosen/kasus/baru", element: <ScenarioWizardPage /> },
              { path: "dosen/kasus/:id/susun", element: <ScenarioWizardPage /> },
              { path: "dosen/kasus/:id", element: <DetailKasusPage /> },
              { path: "dosen/penugasan", element: <PenugasanPage /> },
              { path: "dosen/pengaturan", element: <AccountSettingsPage /> },
            ],
          },
          // ===== Admin =====
          {
            element: <RequireRole allow={["admin"]} />,
            children: [
              { path: "admin", element: <AdminDashboardPage /> },
              { path: "admin/pengguna", element: <AdminUsersPage /> },
              { path: "admin/kelas", element: <AdminClassesPage /> },
              { path: "admin/audit", element: <AdminAuditPage /> },
              { path: "admin/pengaturan", element: <AccountSettingsPage /> },
            ],
          },
            ],
          },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);