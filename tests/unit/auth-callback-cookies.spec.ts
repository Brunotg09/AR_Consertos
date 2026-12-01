import { expect, test } from "@playwright/test";
import {
  copyCookies,
  PendingCookieStore,
  type CookieJar,
} from "../../src/lib/auth-response";

/** Pote de cookies falso com a mesma forma de `NextResponse.cookies`. */
function fakeJar(
  initial: Array<{ name: string; value: string }> = []
): CookieJar & { items: Array<{ name: string; value: string }> } {
  const items = [...initial];
  return {
    items,
    getAll: () => items.map((c) => ({ ...c })),
    set: (cookie) => {
      const i = items.findIndex((c) => c.name === cookie.name);
      if (i >= 0) items[i] = cookie as { name: string; value: string };
      else items.push(cookie as { name: string; value: string });
    },
  };
}

test.describe("copyCookies", () => {
  test("preserva todos os cookies de sessão do Supabase", () => {
    // A sessão vem em chunks: sb-<ref>-auth-token.0, .1, ...
    const source = fakeJar([
      { name: "sb-tyzwzjhwoldzxcybhwda-auth-token.0", value: "chunk0" },
      { name: "sb-tyzwzjhwoldzxcybhwda-auth-token.1", value: "chunk1" },
    ]);
    const target = fakeJar();

    const copied = copyCookies(source, target);

    expect(copied).toBe(2);
    expect(target.items).toEqual(source.items);
  });

  test("origem vazia não copia nada e não lança", () => {
    const source = fakeJar();
    const target = fakeJar([{ name: "preexistente", value: "x" }]);

    expect(copyCookies(source, target)).toBe(0);
    expect(target.items).toEqual([{ name: "preexistente", value: "x" }]);
  });

  test("cookie homônimo na origem substitui o do destino", () => {
    const source = fakeJar([{ name: "sb-auth-token", value: "novo" }]);
    const target = fakeJar([{ name: "sb-auth-token", value: "antigo" }]);

    copyCookies(source, target);

    expect(target.items).toEqual([{ name: "sb-auth-token", value: "novo" }]);
  });

  test("é exatamente o que faltava: redirect sem cópia perde a sessão", () => {
    const source = fakeJar([{ name: "sb-auth-token", value: "sessao" }]);
    const redirectSemCopia = fakeJar(); // NextResponse.redirect novo
    const redirectComCopia = fakeJar();

    copyCookies(source, redirectComCopia);

    // Sem cópia o redirect chega sem sessão (bug original).
    expect(redirectSemCopia.items).toHaveLength(0);
    // Com cópia, a sessão chega ao navegador.
    expect(redirectComCopia.items).toHaveLength(1);
    expect(redirectComCopia.items[0].value).toBe("sessao");
  });
});

test.describe("PendingCookieStore", () => {
  test("acumula entre várias chamadas de setAll", () => {
    const store = new PendingCookieStore();

    store.add([{ name: "a", value: "1" }]);
    store.add([{ name: "b", value: "2" }]);

    expect(store.size).toBe(2);
    expect(store.getAll().map((c) => c.name)).toEqual(["a", "b"]);
  });

  test("chamada repetida do mesmo cookie substitui em vez de duplicar", () => {
    const store = new PendingCookieStore();

    store.add([{ name: "sb-auth-token", value: "v1" }]);
    store.add([{ name: "sb-auth-token", value: "v2" }]);

    expect(store.size).toBe(1);
    expect(store.getAll()[0].value).toBe("v2");
  });

  test("getAll devolve cópia: mutação externa não altera o acervo", () => {
    const store = new PendingCookieStore();
    store.add([{ name: "a", value: "1" }]);

    const snapshot = store.getAll();
    snapshot.push({ name: "injetado", value: "x" });

    expect(store.size).toBe(1);
  });
});
