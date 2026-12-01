/**
 * Auditoria de schema: compara colunas referenciadas no código
 * (.select/.insert/.update/.upsert/.eq/.gte/...) com o schema real do
 * PostgREST (OpenAPI). Acha erros PGRST204 ("column ... does not exist")
 * antes deles virarem 500 em produção.
 *
 * Uso: node scripts/debug/schema-audit.mjs   (lê .env do projeto)
 * Somente LEITURA: só baixa o documento OpenAPI.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readEnv() {
  const env = {};
  try {
    for (const line of readFileSync(join(root, ".env"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    /* sem .env: usa process.env */
  }
  return { ...env, ...process.env };
}

const env = readEnv();
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error("Falta NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const res = await fetch(`${url}/rest/v1/`, {
  headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/openapi+json" },
});
if (!res.ok) {
  console.error(`OpenAPI: HTTP ${res.status}`);
  process.exit(1);
}
const oa = await res.json();
const defs = oa.definitions || oa.components?.schemas || {};
const schema = {};
for (const [table, def] of Object.entries(defs)) {
  schema[table] = new Set(Object.keys(def.properties || {}));
}

// ---------- varre o código ----------
const FILTERS = [
  "eq", "neq", "gt", "gte", "lt", "lte", "in", "is", "like", "ilike",
  "contains", "contained", "filter", "not", "match",
];
const problems = [];
const files = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === ".git") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !name.endsWith(".d.ts")) files.push(p);
  }
}
walk(join(root, "app"));
walk(join(root, "src"));

/** Remove conteúdo entre parênteses (incluindo aninhados): "a, b(c, d)" -> "a, b" */
function stripNestedParens(s) {
  let out = "";
  let depth = 0;
  for (const c of s) {
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += c;
  }
  return out;
}

/**
 * "a, b!fk, c:d, d(x, y), e:f(g), *" -> colunas reais do próprio select.
 * Descarta embutidos (nomes que são tabela no schema) e agregados.
 */
function columnsOfSelect(arg) {
  if (!arg || arg.includes("${")) return null;
  const flat = stripNestedParens(arg);
  const cols = [];
  for (let token of flat.split(",")) {
    token = token.trim();
    if (!token || token === "*" || /^(count|sum|avg|min|max)\b/i.test(token)) continue;
    token = token.split("!")[0].split(":")[0].trim(); // tabela!fk e coluna:tabela
    if (!token || schema[token]) continue; // embutido nomeado como tabela
    cols.push(token);
  }
  return cols;
}

/** Extrai as chaves de profundidade 1 de um objeto literal começando em `{`. */
function objectKeys(text, openIdx) {
  let depth = 0;
  let start = -1;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      depth++;
      if (depth === 1) start = i + 1;
    } else if (c === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i);
    }
  }
  return "";
}

for (const file of files) {
  const rel = file.slice(root.length + 1).replace(/\\/g, "/");
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/\.from\(\s*["'`]([A-Za-z0-9_]+)["'`]\s*\)/);
    if (!m) continue;
    const table = m[1];
    if (!schema[table]) continue; // tabela não exposta/ignorada

    // bloco: do .from() até o próximo .from() (evita vazar para outra query)
    let end = Math.min(i + 40, lines.length);
    for (let j = i + 1; j < end; j++) {
      if (/\.from\(\s*["'`]/.test(lines[j])) {
        end = j;
        break;
      }
    }
    const block = lines.slice(i, end).join("\n");

    const report = (col, how) => {
      if (!col || col.includes("$") || col.includes("(")) return;
      if (!schema[table].has(col)) problems.push(`${rel}:${i + 1}  ${table}.${col}  (${how})`);
    };

    const sel = block.match(/\.select\(\s*["'`]([^"'`]*)["'`]/);
    if (sel && sel[1]) for (const col of columnsOfSelect(sel[1])) report(col, "select");

    for (const op of ["insert", "update", "upsert"]) {
      const om = block.match(new RegExp(`\\.${op}\\(\\s*\\{`));
      if (!om) continue;
      const openIdx = om.index + om[0].length - 1;
      const body = objectKeys(block, openIdx);
      for (const line of body.split("\n")) {
        const km = line.match(/^\s*([A-Za-z0-9_]+)\s*:/);
        if (km) report(km[1], op);
      }
    }

    for (const f of FILTERS) {
      const fm = block.match(new RegExp(`\\.${f}\\(\\s*["'\`]([A-Za-z0-9_]+)["'\`]`));
      if (fm) report(fm[1], `.${f}`);
    }
    const ord = block.match(/\.order\(\s*["'`]([A-Za-z0-9_]+)["'\`]/);
    if (ord) report(ord[1], ".order");
  }
}

const unique = [...new Set(problems)];
if (!unique.length) {
  console.log("OK: nenhuma coluna inexistente referenciada no código.");
} else {
  console.log(`COLUNAS INEXISTENTES NO BANCO (${unique.length}):`);
  for (const p of unique) console.log(" - " + p);
}
