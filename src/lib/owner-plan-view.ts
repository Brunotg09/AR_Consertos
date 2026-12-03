/**
 * Visibilidade dos valores individuais dos planos.
 * Somente o proprietário pode ver o valor da assinatura de cada parceiro.
 */

export type PlanValueVisibility = "visible" | "restricted";

export function getPlanValueVisibility(isOwner: boolean): PlanValueVisibility {
  return isOwner ? "visible" : "restricted";
}

export function renderPlanValue(isOwner: boolean, value: number): string {
  if (!isOwner) return "Valor restrito";
  if (value === 0) return "Grátis";
  return `R$ ${value.toFixed(2).replace(".", ",")}`;
}
