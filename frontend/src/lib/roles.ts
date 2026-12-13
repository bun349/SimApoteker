import type { Role } from "@/types/auth";

export const homeFor = (role: Role) =>
  role === "admin" ? "/admin" : role === "dosen" ? "/dosen" : "/";

export const roleLabel: Record<Role, string> = {
  mahasiswa: "Mahasiswa",
  dosen: "Dosen",
  admin: "Administrator",
};