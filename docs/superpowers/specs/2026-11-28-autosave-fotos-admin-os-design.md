# Spec — Autosave de fotos/assinatura/relatório + gestão admin de OS do parceiro

**Data:** 2026-11-28
**Status:** aprovado pelo usuário
**Escopo:** página de detalhe do serviço do parceiro (`/parceiro/servicos/[orderId]`) + páginas admin de parceiro (`/private/parceiros/[id]`, `/private/parceiros/dashboard`, `/private/parceiros/[id]/os/[orderId]`)

---

## 1. Problema

Hoje, na página do serviço do parceiro:

1. O **arquivo** da foto sobe ao Storage imediatamente, mas o **vínculo com a OS** (`service_orders.before_photos` / `after_photos`) só é gravado quando o usuário clica em **Concluir Serviço** (RPC `complete_partner_service`). Se o parceiro sair da página antes, as fotos ficam órfãs no bucket e a OS fica sem foto.
2. A **assinatura** (data URL no estado React) e o **relatório técnico** têm o mesmo problema.
3. **Não existe** como apagar uma foto já salva: nem da lista, nem do Storage.

No admin:

4. `/private/parceiros/[id]` (tab Serviços) e `/private/parceiros/dashboard` listam os serviços do parceiro, mas **não há link para abrir o detalhe** nem botão para **gerar a OS** do serviço agendado.
5. `/api/partner/os/generate` exige sessão de parceiro → o admin recebe 401 e não consegue gerar a OS de um serviço de parceiro.
6. A página `/private/parceiros/[id]/os/[orderId]` usa o **modelo legado** (`photos` JSONB, `tech_notes`, `client_signature`) e não enxerga as colunas novas (`before_photos`, `after_photos`, `signature_url`, `technical_report`).

---

## 2. Decisões (aprovadas)

| # | Decisão |
|---|---|
| D1 | Autosave cobre **fotos + assinatura + relatório técnico** |
| D2 | Parceiro apaga foto **enquanto o serviço está em andamento** (`status = in_progress`); depois de concluído, **só o admin** |
| D3 | Tela de exclusão do admin: **adaptar a página admin da OS existente** (`/private/parceiros/[id]/os/[orderId]`) |
| D4 | Admin ganha **Abrir detalhe** + **Gerar OS** nas telas de serviço do parceiro (detalhe do parceiro e dashboard) |
| D5 | Persistência via **RPC `save_service_progress`** (SECURITY DEFINER), não update direto do cliente |
| D6 | Ordem do delete: **banco primeiro** (RPC) → depois arquivo no Storage |

---

## 3. Parte A — Autosave + delete (parceiro)

### 3.1 RPC `save_service_progress`

```sql
public.save_service_progress(
  p_service_order_id uuid,
  p_before_photos    text[] DEFAULT NULL,
  p_after_photos     text[] DEFAULT NULL,
  p_signature_url    text   DEFAULT NULL,
  p_technical_report text   DEFAULT NULL
) RETURNS boolean
```

**Semântica dos parâmetros**

| Valor | Efeito |
|---|---|
| `NULL` | mantém o valor atual do campo |
| array (inclusive vazio `{}`) | substitui o array inteiro |
| `''` (string vazia) | limpa o campo |

**Autorização** (dentro da função, `SECURITY DEFINER`, `search_path = public`):

- admin (`public.is_admin()`) → **sempre** permitido;
- dono da OS: `service_orders.accepted_by = partner_id` **ou** `service_orders.partner_id = partner_id`, onde `partner_id` vem de `partners.user_id = auth.uid()`;
- **membro da equipe**: existe `service_team_members.service_order_id = p_service_order_id AND service_team_members.partner_id = partner_id`.

**Regra de status**: para parceiro/membro, a OS precisa estar com `status = 'in_progress'`; caso contrário `RAISE EXCEPTION 'Serviço não está em andamento'`. Admin ignora essa regra.

**Colunas gravadas**: apenas `before_photos`, `after_photos`, `signature_url`, `technical_report`, `updated_at`. Status, valores, `os_type` e `os_generated_at` **não** são tocados.

**Grant:** `TO authenticated`.

### 3.2 Fluxos na página do parceiro

| Ação | Sequência |
|---|---|
| Foto adicionada (câmera ou upload) | 1) `storage.upload` → 2) RPC com o array novo → 3) estado local + URL assinada |
| Foto apagada | 1) RPC com o array **sem** a URL → 2) `storage.remove([path])` → 3) estado local |
| Assinatura capturada | RPC no `mouseup` (`endDraw`) com o data URL |
| Assinatura limpa | RPC com `p_signature_url = ''` |
| Relatório técnico | debounce de 1.2 s após a última tecla → RPC |

**Falha no delete do Storage**: a foto já saiu do banco; mostra aviso "Foto removida da OS, mas o arquivo não pôde ser excluído do storage" (órfão). Nunca fica referência quebrada no banco.

**Feedback**: indicador "Salvando…" / "✓ Salvo" no card (estado local `saveState`).

### 3.3 UI do delete

Botão de lixeira no canto superior direito de cada miniatura (`h-24 w-24`), exibido apenas com `status = in_progress`, com confirmação: *"Apagar esta foto? Ela sai da OS e do storage."*

### 3.4 Regra de "Concluir Serviço"

Continua usando `complete_partner_service` (recebe as mesmas arrays + relatório + assinatura). Com o autosave, os valores já estão no banco — a chamada apenas confirma e muda o status para `completed`.

---

## 4. Parte B — Admin

### 4.1 Geração de OS compartilhada

**`src/lib/serviceOrderOS.ts`** (novo) — extrai de `app/api/partner/os/generate/route.ts`:

- busca a OS via `createAdminSupabase()` (sem embed de `partners`: `service_orders` tem 2 FKs para `partners` → PGRST201);
- resolve `os_type` → variante (`ar` | `basic` | `custom`) e branding (`site_settings.primary_color` para AR; `partner_warranty_templates` para Premium/Cortesia);
- `os_type = 'none'` → grava `os_type = 'partner'` + `os_generated_at` (trava);
- gera o PDF: `generateOSPDF` (marca AR) ou `generatePartnerOSPDF` (marca do parceiro);
- retorna `Uint8Array`.

**Rotas:**

| Rota | Quem | Retorna |
|---|---|---|
| `POST /api/partner/os/generate` (existente, refatorado) | parceiro dono / membro / admin | PDF (`inline` ou `attachment`) |
| `POST /api/admin/os/generate` (nova) | só `is_admin()` | PDF |

### 4.2 Links e botões

| Tela | Adicionado |
|---|---|
| `/private/parceiros/[id]` → tab Serviços | coluna **Ações**: `Abrir` (→ `/private/parceiros/{partnerId}/os/{orderId}`) e `Gerar OS` (baixa o PDF) |
| `/private/parceiros/dashboard` | `Abrir` e `Gerar OS` em cada card de serviço |

O botão `Gerar OS` aparece para OSs com dono (status ≠ `offered`).

### 4.3 Página admin da OS (`/private/parceiros/[id]/os/[orderId]`)

**Leitura**

- Colunas novas: `before_photos`, `after_photos`, `signature_url`, `technical_report`.
- Fallback de leitura para registros antigos: `photos` (JSONB legado), `tech_notes`, `client_signature` — exibidos como "registro anterior", sem escrita.

**Escrita (admin)**

- Apagar foto: RPC `save_service_progress` (admin sempre permitido) → `storage.remove` → estado local. Botão de lixeira **sempre visível**, em qualquer status.
- Upload de foto do admin passa a usar o path novo `so/{orderId}/{timestamp}-{nome}.webp` e a coluna `before_photos` / `after_photos` (o parceiro passa a enxergar).

**Exibição**

- Fotos com **URL assinada** (`signServiceOrderPhotoUrls`), nunca `getPublicUrl` (bucket privado).
- Relatório Técnico e Assinatura em modo leitura (com fallback legado).
- Bloco **Valores**: total, comissão (%), comissão (R$), ganho do parceiro, status do pagamento, `os_type`, `os_generated_at`.
- Bloco **Equipe e Valores** via `EquipeValoresSection mode="admin"`.
- Botão **Gerar OS** em destaque no topo.

**Ações legadas mantidas**: `tech_checkin`, `complete_service_order`, `cancel_service_order` (continuam existindo na página para o fluxo antigo).

---

## 5. Banco de dados

### Migration `supabase/migrations/20261127000006_service_progress_autosave.sql`

- `CREATE OR REPLACE FUNCTION public.save_service_progress(...)` (SECURITY DEFINER).
- `GRANT EXECUTE ... TO authenticated`.
- Sem `DELETE`/`UPDATE` de policies de Storage (a migration 5 já cobre INSERT/SELECT/DELETE no bucket `service-order-photos` com o path `so/{orderId}/...`).

> A migration é aplicada pelo usuário no **SQL Editor** (o CLI não tem acesso ao projeto `tyzwzjhwoldzxcybhwda`).

---

## 6. Arquivos afetados

| Arquivo | Mudança |
|---|---|
| `supabase/migrations/20261127000006_service_progress_autosave.sql` | **novo** — RPC |
| `app/parceiro/servicos/[orderId]/page.tsx` | autosave, delete, indicador de salvo, lixeira nas miniaturas |
| `src/lib/imageUtils.ts` | já tem `signServiceOrderPhotoUrls`; usar `extractStoragePath` no delete |
| `src/lib/serviceOrderOS.ts` | **novo** — geração de OS compartilhada |
| `app/api/partner/os/generate/route.ts` | refatora para usar a lib compartilhada |
| `app/api/admin/os/generate/route.ts` | **novo** — admin only |
| `app/private/parceiros/[id]/page.tsx` | colunas Ações (Abrir / Gerar OS) |
| `app/private/parceiros/dashboard/page.tsx` | botões Abrir / Gerar OS nos cards |
| `app/private/parceiros/[id]/os/[orderId]/page.tsx` | migra para o modelo novo + delete + Gerar OS + Equipe e Valores |

**Intocáveis:** `app/api/chat/route.ts`. **Sem `git add` / `git commit`** (o usuário faz).

---

## 7. Verificação

1. `npx tsc --noEmit` limpo a cada etapa.
2. Manual (dev server na porta 3000):
   - adicionar foto → recarregar → foto continua (prova o autosave);
   - adicionar 2ª foto → array final correto;
   - apagar foto → some da lista **e** some do bucket (conferir via Storage API);
   - assinatura e relatório → recarregar → continuam;
   - concluir serviço → status `completed` → parceiro não consegue mais alterar (RPC bloqueia);
   - admin: "Abrir" e "Gerar OS" nas duas telas; admin apaga foto de serviço concluído; PDF da OS da AR sai com a marca A.R. Consertos.
3. `npx playwright test tests/oferta-equipe.spec.ts` quando houver credenciais.

---

## 8. Fora de escopo

- Embed das fotos no PDF da OS (`generatePartnerOSPDF` recebe as URLs mas não as embute).
- Painel admin novo de fotos (o delete do admin fica na página da OS).
- Alterar `complete_partner_service` (continua compatível).
- Limpeza de órfãos antigos no bucket.
