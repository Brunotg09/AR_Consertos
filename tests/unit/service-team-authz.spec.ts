import { expect, test } from "@playwright/test";
import {
  resolveServiceTeamAccess,
  type ServiceTeamAnchor,
  type ServiceTeamCaller,
} from "../../src/lib/service-team-authz";

const OWNER: ServiceTeamCaller = { isAdmin: false, partnerId: "p-owner" };
const MEMBER: ServiceTeamCaller = { isAdmin: false, partnerId: "p-member" };
const STRANGER: ServiceTeamCaller = { isAdmin: false, partnerId: "p-stranger" };
const NO_PARTNER: ServiceTeamCaller = { isAdmin: false, partnerId: null };
const ADMIN: ServiceTeamCaller = { isAdmin: true, partnerId: null };
const ADMIN_WITH_PARTNER: ServiceTeamCaller = { isAdmin: true, partnerId: "p-admin" };

const ANCHOR: ServiceTeamAnchor = {
  ownerPartnerId: "p-owner",
  teamPartnerIds: ["p-owner", "p-member"],
};

const UNRESOLVED: ServiceTeamAnchor = {
  ownerPartnerId: null,
  teamPartnerIds: [],
};

test.describe("resolveServiceTeamAccess", () => {
  test("dono lê e edita a própria âncora", () => {
    expect(resolveServiceTeamAccess(OWNER, ANCHOR)).toEqual({
      canRead: true,
      canEdit: true,
    });
  });

  test("membro lê, mas não edita", () => {
    expect(resolveServiceTeamAccess(MEMBER, ANCHOR)).toEqual({
      canRead: true,
      canEdit: false,
    });
  });

  test("parceiro de terceiro não lê nem edita (IDOR)", () => {
    expect(resolveServiceTeamAccess(STRANGER, ANCHOR)).toEqual({
      canRead: false,
      canEdit: false,
    });
  });

  test("admin lê e edita mesmo sem registro de parceiro", () => {
    expect(resolveServiceTeamAccess(ADMIN, ANCHOR)).toEqual({
      canRead: true,
      canEdit: true,
    });
    expect(resolveServiceTeamAccess(ADMIN_WITH_PARTNER, UNRESOLVED)).toEqual({
      canRead: true,
      canEdit: true,
    });
  });

  test("chamador autenticado sem parceiro não acessa âncora de terceiro", () => {
    expect(resolveServiceTeamAccess(NO_PARTNER, ANCHOR)).toEqual({
      canRead: false,
      canEdit: false,
    });
  });

  test("âncora não resolvida só abre para admin", () => {
    expect(resolveServiceTeamAccess(OWNER, UNRESOLVED).canRead).toBe(false);
    expect(resolveServiceTeamAccess(MEMBER, UNRESOLVED).canRead).toBe(false);
    expect(resolveServiceTeamAccess(ADMIN, UNRESOLVED).canRead).toBe(true);
  });

  test("partnerId nulo nunca é tratado como dono ou membro", () => {
    const anchorComNull: ServiceTeamAnchor = {
      ownerPartnerId: null,
      teamPartnerIds: [],
    };
    expect(resolveServiceTeamAccess(NO_PARTNER, anchorComNull)).toEqual({
      canRead: false,
      canEdit: false,
    });
  });

  test("casos quebrariam se a checagem viesse depois da leitura", () => {
    // Regressão do bug original: `can_edit` era calculado, mas a leitura
    // acontecia antes — terceiro lia mesmo com can_edit false.
    const access = resolveServiceTeamAccess(STRANGER, ANCHOR);
    expect(access.canRead).toBe(false);
    expect(access.canEdit).toBe(false);
  });
});
