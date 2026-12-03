import { expect, test } from "@playwright/test";
import { evaluateOwnerAccess } from "../../src/lib/owner-api";

test("owner com sessão válida é autorizado", async () => {
  const result = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "owner-id" } }, error: null }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: true, error: null }),
  });
  expect(result).toEqual({ ok: true, userId: "owner-id" });
});

test("admin comum é negado", async () => {
  const result = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "admin-id" } }, error: null }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: false, error: null }),
  });
  expect(result.ok).toBe(false);
});

test("falha de auth, 2FA ou RPC nega com fail-closed", async () => {
  const withoutUser = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: null }, error: new Error("no session") }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: false, error: null }),
  });
  const twoFaPending = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "x" } }, error: null }),
    verifyTwoFa: async () => ({ ok: false }),
    isOwner: async () => ({ data: true, error: null }),
  });
  const rpcError = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "x" } }, error: null }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: null, error: new Error("rpc failed") }),
  });
  expect(withoutUser.ok).toBe(false);
  expect(twoFaPending.ok).toBe(false);
  expect(rpcError.ok).toBe(false);
});
