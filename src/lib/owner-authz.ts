/**
 * Regra pura de acesso à central do proprietário.
 *
 * A autorização real é feita no servidor pela RPC `is_owner()`; esta função
 * apenas mantém a regra de papel em um único lugar para testes e uso no UI.
 */
export function canAccessOwnerPanel(role: string | null | undefined): boolean {
  return role === "owner";
}
