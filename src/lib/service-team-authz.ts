/**
 * Regra de acesso à equipe de um serviço.
 *
 * Função pura, sem I/O: centraliza a única decisão de autorização desta
 * rota para que a matriz de casos possa ser testada diretamente.
 *
 * Regras:
 *  - admin          -> lê e edita qualquer âncora;
 *  - dono da âncora -> lê e edita a própria âncora;
 *  - membro         -> lê a âncora em que já é membro (a UI exibe os
 *                      valores para todos), mas não edita;
 *  - demais         -> nada.
 */

export interface ServiceTeamCaller {
  isAdmin: boolean;
  /** id do registro partners do chamador; null se não for parceiro. */
  partnerId: string | null;
}

export interface ServiceTeamAnchor {
  /** Parceiro dono da ficha/OS, ou null quando não resolvido. */
  ownerPartnerId: string | null;
  /** Parceiros já vinculados à âncora em service_team_members. */
  teamPartnerIds: readonly string[];
}

export interface ServiceTeamAccess {
  canRead: boolean;
  canEdit: boolean;
}

export function resolveServiceTeamAccess(
  caller: ServiceTeamCaller,
  anchor: ServiceTeamAnchor
): ServiceTeamAccess {
  const { isAdmin, partnerId } = caller;
  const { ownerPartnerId, teamPartnerIds } = anchor;

  const isOwner = partnerId != null && ownerPartnerId === partnerId;
  const isMember =
    partnerId != null && teamPartnerIds.includes(partnerId);

  return {
    canRead: isAdmin || isOwner || isMember,
    canEdit: isAdmin || isOwner,
  };
}
