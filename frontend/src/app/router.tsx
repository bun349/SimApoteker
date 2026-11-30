import { createBrowserRouter } from "react-router";
import { AppShell } from "@/components/layout/AppShell";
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
import PlaceholderPage from "@/pages/PlaceholderPage";
import ScenarioWizardPage from "@/pages/dosen/ScenarioWizardPage";
import DetailKasusPage from "@/pages/dosen/DetailKasusPage";
import PenugasanPage from "@/pages/dosen/PenugasanPage";
import RekapKelasPage from "@/pages/dosen/RekapKelasPage";
import AntreanTinjauanPage from "@/pages/dosen/AntreanTinjauanPage";
import DosenRaporReviewPage from "@/pages/dosen/DosenRaporReviewPage";
import DosenDashboardPage from "@/pages/dosen/DosenDashboardPage";
import AccountSettingsPage from "@/pages/AccountSettingsPage";
import ForceChangePasswordPage from "@/pages/ForceChangePasswordPage";
import AdminDashboardPage from "@/pages/admin/AdminDashboardPage";
import AdminUsersPage from "@/pages/admin/AdminUsersPage";
import AdminClassesPage from "@/pages/admin/AdminClassesPage";
import AdminAuditPage from "@/pages/admin/AdminAuditPage";
import UserGuidePage from "@/pages/UserGuidePage";

const page = (path: string, title: string) => ({
  path,
  element: <PlaceholderPage title={title} />,
});

export const router = createBrowserRouter([
  { path: "/login", element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      { path: "ganti-password", element: <ForceChangePasswordPage /> },
      {
        element: <AppShell />,
        children: [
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
              // Placeholder untuk menu mahasiswa yang baru ditambahkan
              page("rekam-medis", "Arsip Rekam Medis (Formulir 5 & 7)"),
              { path: "panduan", element: <UserGuidePage /> },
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
              page("dosen/kasus/:id/uji", "Uji Coba Skenario"),
              { path: "dosen/penugasan", element: <PenugasanPage /> },
              { path: "dosen/panduan", element: <UserGuidePage /> },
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
              { path: "admin/panduan", element: <UserGuidePage /> },
              { path: "admin/pengaturan", element: <AccountSettingsPage /> },
            ],
          },
        ],
      },
    ],
  },
]);