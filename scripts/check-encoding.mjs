#!/usr/bin/env node
/**
 * Guard de encoding — detecta mojibake (UTF-8 interpretado como Latin-1/Windows-1252).
 *
 * Exemplo de mojibake: "Visão" -> "VisÃ£o", "negócio" -> "negÃ³cio"
 *
 * Roda antes do build/typecheck. Se encontrar texto corrompido, falha o build
 * para o erro NÃO chegar em produção.
 *
 * Uso:
 *   node scripts/check-encoding.mjs            # verifica
 *   node scripts/check-encoding.mjs --fix      # corrige automaticamente
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIX = process.argv.includes("--fix");

const SKIP_DIRS = new Set([
  "node_modules", ".git", ".next", ".next-build", "out", "dist", "build",
  ".vercel", "coverage", ".turbo", "playwright-report", "test-results",
]);
const EXTS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".scss", ".json",
  ".sql", ".md", ".mdx", ".html", ".yml", ".yaml", ".txt",
]);

// Este arquivo CONTEM os padroes de mojibake como literais -> nao se auto-verifica
const SELF = path.resolve(fileURLToPath(import.meta.url));

// "Ã" seguido de byte Latin-1 (A3 -> ³, A7 -> §, E3 -> ã...)
// "Â" seguido de byte Latin-1
// "â€" (smart quotes/dashes corrompidos)
const MOJIBAKE = /Ã[\u0080-\u00BF][\u0080-\u00BF\u00A0-\u00FF]?|Â[\u0080-\u00BF]|â€[\u0080-\u00BF]{1,3}/g;

// Substituições seguras (aplicadas na ordem)
const REPLACEMENTS = [
  [/Ã¡/g, "á"], [/Ã©/g, "é"], [/Ã­/g, "í"], [/Ã³/g, "ó"], [/Ãº/g, "ú"],
  [/Ã£/g, "ã"], [/Ãµ/g, "ù"], [/Ã¶/g, "ö"], [/Ã©/g, "é"],
  [/Ã§/g, "ç"], [/Ã¢/g, "â"], [/Ãª/g, "ê"], [/Ã¬/g, "ì"], [/Ã¯/g, "ï"],
  [/Ã³/g, "ó"], [/Ãº/g, "ú"],
  [/Ã‡/g, "ç"], [/ÃŠ/g, "Š"], [/Ã‰/g, "‰"],
  [/Â°/g, "°"], [/Â·/g, "·"], [/Â«/g, "«"], [/Â»/g, "»"], [/Â€/g, "€"],
  [/Â‘/g, "‘"], [/Â’/g, "’"], [/Â“/g, "“"], [/Â”/g, "”"],
  [/Â­/g, "­"], [/Â /g, " "], [/Â/g, ""],
  [/â€™/g, "’"], [/â€œ/g, "“"], [/â€/g, "”"], [/â€“/g, "–"],
  [/â€”/g, "—"], [/â€¦/g, "…"], [/â€¢/g, "•"], [/â€x27/g, "'"],
  [/â€œ/g, "“"], [/â€/g, "”"],
];

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(full, out);
    } else {
      if (!EXTS.has(path.extname(e.name).toLowerCase())) continue;
      out.push(full);
    }
  }
  return out;
}

function fixText(text) {
  let out = text;
  for (const [re, rep] of REPLACEMENTS) out = out.replace(re, rep);
  return out;
}

const files = walk(ROOT);
const badFiles = [];
let fixedCount = 0;

for (const file of files) {
  if (path.resolve(file) === SELF) continue;
  const raw = fs.readFileSync(file, "utf8");
  if (!MOJIBAKE.test(raw)) {
    MOJIBAKE.lastIndex = 0;
    continue;
  }
  MOJIBAKE.lastIndex = 0;

  const rel = path.relative(ROOT, file);
  if (FIX) {
    const fixed = fixText(raw);
    // Valida: nao pode Introduzir U+FFFD
    if (fixed.includes("\uFFFD")) {
      console.error(`  [SKIP] ${rel} (correcao automatica geraria caractere invalido)`);
      badFiles.push({ rel, manual: true });
      continue;
    }
    fs.writeFileSync(file, fixed, "utf8");
    fixedCount++;
    console.log(`  [FIX] ${rel}`);
  } else {
    const lines = raw.split(/\r?\n/);
    const hits = [];
    lines.forEach((ln, i) => {
      MOJIBAKE.lastIndex = 0;
      if (MOJIBAKE.test(ln)) {
        hits.push({ n: i + 1, text: ln.trim().slice(0, 100) });
      }
    });
    badFiles.push({ rel, hits });
  }
}

if (FIX) {
  console.log(`\n${fixedCount} arquivo(s) corrigido(s).`);
  if (badFiles.length) {
    console.log(`${badFiles.length} arquivo(s) precisam de correcao manual:`);
    for (const b of badFiles) console.log(`  - ${b.rel}`);
    process.exit(1);
  }
  console.log("Encoding OK.");
} else if (badFiles.length) {
  console.error(`\n${badFiles.length} arquivo(s) com mojibake:\n`);
  for (const b of badFiles) {
    console.error(`  ${b.rel}`);
    for (const h of (b.hits || []).slice(0, 6)) console.error(`    ${h.n}: ${h.text}`);
  }
  console.error(`\nCorrecao automatica: node scripts/check-encoding.mjs --fix`);
  process.exit(1);
} else {
  console.log(`Encoding OK (${files.length} arquivos verificados).`);
}
