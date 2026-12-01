import { expect, test } from "@playwright/test";
import {
  canPostToChatSession,
  CLIENT_NOTIFICATION_EVENTS,
  isClientNotificationEvent,
  isServerOnlyNotificationEvent,
  resolveChatSender,
} from "../../src/lib/notification-authz";

test.describe("eventos financeiros nunca vêm do cliente", () => {
  test("payment_received NÃO é evento de cliente", () => {
    expect(isClientNotificationEvent("payment_received")).toBe(false);
    expect(CLIENT_NOTIFICATION_EVENTS).not.toContain("payment_received");
  });

  test("payment_received é marcado como somente-servidor", () => {
    expect(isServerOnlyNotificationEvent("payment_received")).toBe(true);
  });

  test("eventos operacionais continuam permitidos", () => {
    for (const e of [
      "offer_accepted",
      "service_completed",
      "service_started",
      "service_cancelled",
    ]) {
      expect(isClientNotificationEvent(e)).toBe(true);
      expect(isServerOnlyNotificationEvent(e)).toBe(false);
    }
  });

  test("evento desconhecido é inválido", () => {
    expect(isClientNotificationEvent("admin_promoted")).toBe(false);
    expect(isClientNotificationEvent("")).toBe(false);
  });
});

test.describe("remetente derivado da sessão", () => {
  test("admin vira admin; demais viram user", () => {
    expect(resolveChatSender(true)).toBe("admin");
    expect(resolveChatSender(false)).toBe("user");
  });

  test("não existe terceiro valor injetável", () => {
    // O corpo da requisição não participa da decisão.
    expect(["admin", "user"]).toContain(resolveChatSender(false));
  });
});

test.describe("participação na conversa", () => {
  test("dono da sessão participa", () => {
    expect(
      canPostToChatSession({
        userId: "u1",
        isAdmin: false,
        sessionUserId: "u1",
      })
    ).toBe(true);
  });

  test("admin participa de qualquer sessão", () => {
    expect(
      canPostToChatSession({
        userId: "admin-1",
        isAdmin: true,
        sessionUserId: "u1",
      })
    ).toBe(true);
  });

  test("terceiro NÃO participa (spoofing/IDOR)", () => {
    expect(
      canPostToChatSession({
        userId: "intruso",
        isAdmin: false,
        sessionUserId: "u1",
      })
    ).toBe(false);
  });

  test("parceiro vinculado participa", () => {
    expect(
      canPostToChatSession({
        userId: "p1",
        isAdmin: false,
        sessionUserId: "u1",
        sessionPartnerUserId: "p1",
      })
    ).toBe(true);
  });

  test("admin atribuído à sessão participa mesmo sem flag admin", () => {
    expect(
      canPostToChatSession({
        userId: "gestor-1",
        isAdmin: false,
        sessionUserId: "u1",
        sessionAdminIds: ["gestor-1"],
      })
    ).toBe(true);
  });

  test("userId vazio nunca participa", () => {
    expect(
      canPostToChatSession({
        userId: "",
        isAdmin: false,
        sessionUserId: "",
      })
    ).toBe(false);
  });
});
