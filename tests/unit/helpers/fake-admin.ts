/**
 * Fake mínimo do cliente Supabase (PostgREST) para testar efeitos
 * operacionais (T8/T9) sem rede nem banco.
 *
 * Só implementa as cadeias usadas pelo código testado:
 *   from().select().eq().maybeSingle()
 *   from().update().eq()[.eq()].select()   → aplica e devolve linhas
 *   from().insert()                        → adiciona linha
 *   rpc()                                  → registra/chama
 */

type Row = Record<string, unknown>;

export interface FakeDb {
  service_orders?: Row[];
  order_items?: Row[];
  orders?: Row[];
  partner_notifications?: Row[];
}

interface Ctx {
  table: string;
  op: "" | "select" | "update" | "insert";
  payload: Row | null;
  filters: [string, unknown][];
  returning: boolean;
}

function freshCtx(): Ctx {
  return { table: "", op: "", payload: null, filters: [], returning: false };
}

export interface FakeAdmin {
  from: (table: string) => any;
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  /** Chamadas a release_stock, em ordem. */
  released: { product_id: number; qty: number }[][];
  /** RPCs chamadas, em ordem. */
  rpcCalls: string[];
  db: FakeDb;
}

export function createFakeAdmin(
  db: FakeDb,
  opts: { failReleaseStock?: boolean } = {}
): FakeAdmin {
  const released: { product_id: number; qty: number }[][] = [];
  const rpcCalls: string[] = [];

  const tableRows = (name: string): Row[] => ((db as any)[name] ??= []);

  function makeChain() {
    let ctx = freshCtx();

    const matches = (row: Row) =>
      ctx.filters.every(([col, value]) => String(row[col]) === String(value));

    const applyUpdate = (): Row[] => {
      const updated: Row[] = [];
      for (const row of tableRows(ctx.table)) {
        if (matches(row)) {
          Object.assign(row, ctx.payload ?? {});
          updated.push({ ...row });
        }
      }
      return updated;
    };

    const resolveTerminal = (): { data: unknown; error: null } => {
      if (ctx.op === "select") {
        const found = tableRows(ctx.table).filter(matches);
        return { data: ctx.returning ? found : found, error: null };
      }
      if (ctx.op === "update") {
        const updated = applyUpdate();
        return { data: ctx.returning ? updated : undefined, error: null };
      }
      if (ctx.op === "insert" && ctx.payload) {
        tableRows(ctx.table).push(ctx.payload);
        return { data: ctx.returning ? [{ ...ctx.payload }] : undefined, error: null };
      }
      return { data: undefined, error: null };
    };

    const api: any = {
      from(table: string) {
        ctx = freshCtx();
        ctx.table = table;
        return api;
      },
      select(_cols?: string) {
        if (ctx.op === "") ctx.op = "select";
        else ctx.returning = true;
        return api;
      },
      update(payload: Row) {
        ctx.op = "update";
        ctx.payload = payload;
        return api;
      },
      insert(payload: Row) {
        ctx.op = "insert";
        ctx.payload = payload;
        return api;
      },
      eq(col: string, value: unknown) {
        ctx.filters.push([col, value]);
        return api;
      },
      async maybeSingle() {
        const found = tableRows(ctx.table).filter(matches);
        return { data: found[0] ?? null, error: null };
      },
      async single() {
        const found = tableRows(ctx.table).filter(matches);
        if (found.length === 0) return { data: null, error: { message: "0 rows" } };
        return { data: found[0], error: null };
      },
      then(
        onFulfilled?: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) {
        return Promise.resolve(resolveTerminal()).then(onFulfilled, onRejected);
      },
    };

    return api;
  }

  return {
    from: (table: string) => {
      const chain = makeChain();
      chain.from(table);
      return chain;
    },
    rpc: async (name: string, args?: Record<string, unknown>) => {
      rpcCalls.push(name);
      if (name === "release_stock") {
        if (opts.failReleaseStock) {
          return { data: null, error: { message: "Falha ao devolver estoque: boom" } };
        }
        released.push(((args?.items as { product_id: number; qty: number }[]) ?? []).map((i) => ({ ...i })));
        return { data: { success: true }, error: null };
      }
      return { data: null, error: null };
    },
    released,
    rpcCalls,
    db,
  };
}
