// ============================================================
// Guard de ambiente — módulo exclusivo do servidor.
// Importe esta linha PRIMEIRA em todo módulo que lê segredos
// (GEMINI/ARC_SYS_VISION_KEY, SUPABASE_SERVICE_ROLE_KEY, MP_ACCESS_TOKEN...).
//
//   import "@/server/server-only";
//
// Se o bundle do navegador chegar a importar um desses módulos,
// o `typeof window` dispara e o build/runtime quebra em vez de
// vazar a credencial.
// ============================================================
if (typeof window !== "undefined") {
  throw new Error(
    "Este módulo é exclusivo do servidor e não pode ser executado no navegador.",
  );
}

export {};
