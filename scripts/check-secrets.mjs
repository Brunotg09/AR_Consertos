// ============================================================
// check-secrets.mjs — auditoria de vazamento de credenciais.
//
// Roda:  node scripts/check-secrets.mjs   (ou npm run check:secrets)
// Sai com exit 1 e lista arquivo:linha se encontrar algo.
//
// Checagens:
//  1. Chave Gemini/AIza (\bAIza[0-9A-Za-z_-]{20,}\b) em arquivo versionado.
//  2. Valor real de variável KEY/SECRET/TOKEN/PASSWORD de .env* aparecendo
//     em qualquer arquivo que NÃO é .env*.
//  3. Variável NEXT_PUBLIC_* cujo valor case com a chave AIza (bundle do
//     navegador por definição) e valores NEXT_PUBLIC_* secretos em geral.
//  4. .gitignore cobrindo .env e .env.local (ou .env*.local).
//  5. Arquivo com "use client" importando src/server.
//  6. .env.example com valor real em variável sensível.
//  7. Bundle do navegador (.next/static) contendo algum segredo.
// ============================================================
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GEMINI_RE = /\bAIza[0-9A-Za-z_-]{20,}\b/;
const SECRET_NAME_RE = /(KEY|SECRET|TOKEN|PASSWORD)/;
const PUBLIC_PREFIX = "NEXT_PUBLIC_";
const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".next-build",
  "dist",
  "build",
  "coverage",
  "playwright-report",
  "test-results",
  ".vercel",
  ".temp",
]);
const BINARY_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".avif", ".bmp",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".webm", ".mp4", ".mov", ".mp3", ".wav",
  ".zip", ".gz", ".tar", ".rar", ".7z",
  ".pdf", ".node", ".wasm", ".sqlite", ".db",
]);
const MAX_FILE_BYTES = 8 * 1024 * 1024; // ignora arquivos gigantes
const PLACEHOLDER_RE = /^(|change[-_ ]?me|xxx|your[-_].*|seu[-_].*|placeholder)$/i;

const errors = [];
const warnings = [];
const error = (file, line, msg) => errors.push(`${file}:${line} — ${msg}`);
const warn = (file, line, msg) => warnings.push(`${file}:${line} — ${msg}`);

/** Lê .env / .env.local / .env.*.local (nunca .env.example) e retorna {nome: valor}. */
function readSecretEnv() {
  const out = {};
  let entries = [];
  try {
    entries = fs.readdirSync(ROOT, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (!e.isFile() || !e.name.startsWith(".env")) continue;
    if (e.name === ".env.example" || e.name.endsWith(".example")) continue;
    const rel = e.name;
    const txt = fs.readFileSync(path.join(ROOT, e.name), "utf8");
    for (const raw of txt.split(/\r?\n/)) {
      const m = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      const [, name, valueRaw] = m;
      const value = valueRaw.trim().replace(/^["']|["']$/g, "");
      if (!SECRET_NAME_RE.test(name)) continue;
      if (value.length < 8 || PLACEHOLDER_RE.test(value)) continue;
      out[name] = { value, file: rel };
    }
  }
  return out;
}

/** Lista de arquivos a auditar: versionados + não rastreados (não ignorados). */
function listFiles() {
  try {
    const out = execSync("git ls-files -c -o --exclude-standard", {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    return out.split(/\r?\n/).filter(Boolean);
  } catch {
    // fallback: caminhada no disco
    const found = [];
    const walk = (dir, prefix) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (IGNORE_DIRS.has(e.name)) continue;
          walk(path.join(dir, e.name), `${prefix}${e.name}/`);
        } else if (e.isFile()) {
          found.push(`${prefix}${e.name}`);
        }
      }
    };
    walk(ROOT, "");
    return found;
  }
}

function readLines(rel) {
  const abs = path.join(ROOT, rel);
  try {
    if (fs.statSync(abs).size > MAX_FILE_BYTES) return null;
    if (BINARY_EXT.has(path.extname(abs).toLowerCase())) return null;
    return fs.readFileSync(abs, "utf8").split(/\r?\n/);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------
// 1 + 2 + 3. Varredura dos arquivos
// ------------------------------------------------------------
const secrets = readSecretEnv();
const files = listFiles().filter((f) => !path.basename(f).startsWith(".env"));

for (const rel of files) {
  const lines = readLines(rel);
  if (!lines) continue;

  lines.forEach((line, i) => {
    const n = i + 1;

    if (GEMINI_RE.test(line)) {
      error(rel, n, "chave Gemini/AIza em arquivo versionado");
    }

    for (const [name, { value, file }] of Object.entries(secrets)) {
      if (!line.includes(value)) continue;
      if (name.startsWith(PUBLIC_PREFIX)) {
        warn(rel, n, `${name} (valor público por definição) repetido fora de ${file}`);
      } else {
        error(rel, n, `valor de ${name} (${file}) aparece em arquivo versionado`);
      }
    }
  });
}

// 3b. NEXT_PUBLIC_* no próprio .env cujo valor parece chave AIza
for (const [name, { value }] of Object.entries(secrets)) {
  if (name.startsWith(PUBLIC_PREFIX) && GEMINI_RE.test(value)) {
    error(name, 0, "variável NEXT_PUBLIC_ contém chave Gemini (vai para o bundle)");
  }
}

// ------------------------------------------------------------
// 4. .gitignore cobre .env e .env.local
// ------------------------------------------------------------
{
  const gi = readLines(".gitignore") || [];
  const hasEnv = gi.some((l) => /^\s*\.env\s*$/.test(l));
  const hasLocal = gi.some((l) => /^\s*\.env(\*)?\.local\s*$/.test(l));
  if (!hasEnv) error(".gitignore", 0, "falta a linha '.env'");
  if (!hasLocal) error(".gitignore", 0, "falta '.env.local' ou '.env*.local'");
}

// ------------------------------------------------------------
// 5. "use client" importando src/server
// ------------------------------------------------------------
for (const rel of files) {
  if (!/\.(ts|tsx|js|jsx)$/.test(rel)) continue;
  const lines = readLines(rel);
  if (!lines) continue;
  const head = lines.slice(0, 10).join("\n");
  if (!/["']use client["']/.test(head)) continue;
  lines.forEach((line, i) => {
    if (/from\s+["'][^"']*(?:src\/server|@\/server\/)/.test(line) ||
        /import\s*\(\s*["'][^"']*(?:src\/server|@\/server\/)/.test(line)) {
      error(rel, i + 1, '"use client" importa módulo de src/server');
    }
  });
}

// ------------------------------------------------------------
// 6. .env.example sem valor real
// ------------------------------------------------------------
{
  const ex = readLines(".env.example");
  if (ex) {
    ex.forEach((line, i) => {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) return;
      const [, name, valueRaw] = m;
      const value = valueRaw.trim().replace(/^["']|["']$/g, "");
      if (!SECRET_NAME_RE.test(name)) return;
      if (value && !PLACEHOLDER_RE.test(value)) {
        error(".env.example", i + 1, `${name} com valor aparentemente real`);
      }
      if (GEMINI_RE.test(value)) {
        error(".env.example", i + 1, `${name} contém chave Gemini`);
      }
    });
  }
}

// ------------------------------------------------------------
// 7. Bundle do navegador (.next/static) — prova de que é privada
// ------------------------------------------------------------
{
  const staticDir = path.join(ROOT, ".next", "static");
  if (fs.existsSync(staticDir)) {
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) {
          walk(abs);
          continue;
        }
        const rel = path.relative(ROOT, abs).replace(/\\/g, "/");
        if (BINARY_EXT.has(path.extname(e.name).toLowerCase())) continue;
        const lines = readLines(rel);
        if (!lines) continue;
        lines.forEach((line, i) => {
          for (const [name, { value }] of Object.entries(secrets)) {
            if (name.startsWith(PUBLIC_PREFIX)) continue;
            if (line.includes(value)) {
              error(rel, i + 1, `segredo ${name} presente no bundle do navegador`);
            }
          }
        });
      }
    };
    walk(staticDir);
  }
}

// ------------------------------------------------------------
// Relatório
// ------------------------------------------------------------
const scanCount = files.length;
console.log(`check-secrets: ${scanCount} arquivos auditados, ${Object.keys(secrets).length} segredos em .env*.`);

for (const w of warnings) console.log(`AVISO  ${w}`);
if (errors.length) {
  console.log(`\nFALHOU — ${errors.length} problema(s):`);
  for (const e of errors) console.log(`  ${e}`);
  process.exit(1);
}
console.log("OK — nenhuma credencial em arquivo versionado nem no bundle do navegador.");
