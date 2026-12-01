# Autosave de fotos/assinatura/relatório + gestão admin de OS do parceiro — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gravar automaticamente na OS as fotos, a assinatura e o relatório técnico do serviço (sem depender do botão "Concluir Serviço"), permitir apagar foto (do banco e do Storage), e dar ao admin acesso para abrir o detalhe do serviço do parceiro e gerar a OS agendada.

**Architecture:** Uma RPC nova (`save_service_progress`, SECURITY DEFINER) centraliza a escrita do progresso do serviço, validando dono/membro da equipe/admin e o status `in_progress`. O cliente (parceiro e admin) usa uma lib compartilhada (`src/lib/serviceProgress.ts`) que chama a RPC e apaga o arquivo no Storage. A geração de OS é extraída para uma lib server-side (`src/lib/serviceOrderOS.ts`) consumida por duas rotas: a do parceiro (já existente, refatorada) e a nova do admin.

**Tech Stack:** Next.js 14 (App Router, route handlers), React 18 client components, TypeScript 5.2, Supabase (PostgREST + Storage), jsPDF/pdf-lib, Playwright (e2e), Tailwind.

**Spec:** `docs/superpowers/specs/2026-11-28-autosave-fotos-admin-os-design.md`

## Global Constraints

- `app/api/chat/route.ts` é **intocável** — não editar, não formatar, não mover.
- **Não** executar `git add` nem `git commit` (o usuário faz). Nenhum passo deste plano commita.
- **Não** matar processos node e **não** apagar `.next` (dev server roda na porta 3000).
- `npx tsc --noEmit` precisa estar **limpo ao final de cada task**.
- Migrations são aplicadas pelo **usuário no SQL Editor** (o CLI não tem acesso ao projeto `tyzwzjhwoldzxcybhwda`). O plano entrega o arquivo `.sql`; não tenta aplicar.
- Bucket `service-order-photos` é **privado**: exibir sempre via URL assinada (`signServiceOrderPhotoUrls`); nunca `getPublicUrl` para `<img src>`.
- Path de upload de foto da OS: `so/{serviceOrderId}/{timestamp}-{nomeDoArquivo}` (o bucket aceita só `image/jpeg|png|webp|heic`; o app comprime para WebP).
- `service_orders` tem **duas** FKs para `partners` (`partner_id`, `accepted_by`) → nunca usar embed `partners!` sem especificar a FK (erro PGRST201).
- RPCs novas: `SECURITY DEFINER` + `SET search_path = public` + validação interna de autorização (nunca confiar só no RLS do cliente).
- Textos de UI em **português**; padrão visual do projeto (cards `rounded-2xl border border-white/10 bg-white/[0.02]`, dourado `#C9A84C`, roxo `#8B5CF6`, verde `#22c55e`, vermelho `#EF4444`).

## Review Focus

1. **Foto adicionada e o usuário sai da página antes de qualquer clique** → a foto precisa estar gravada na OS (o autosave roda logo após o upload, não no "Concluir Serviço").
2. **Arquivo no Storage some mas a URL continua no banco** → a foto aparece quebrada na OS e no PDF. Ordem obrigatória: banco primeiro, Storage depois; se o Storage falhar, avisar (órfão é aceitável, referência quebrada não).
3. **Serviço já concluído** → o parceiro não pode mais alterar fotos/assinatura/relatório (RPC recusa com "Serviço não está em andamento"), mas o **admin pode** (admin sempre).
4. **URL assinada expirada (24 h)** → a página do admin não pode mostrar `publicUrl` de bucket privado (400 "Bucket not found"); tem que assinar na hora.
5. **OS com `os_type = 'none'` gerada pelo admin** → precisa travar em `partner` + `os_generated_at` (nunca gerar duas vezes com tipos diferentes).

---

### Task 1: RPC `save_service_progress`

**Files:**
- Create: `supabase/migrations/20261127000006_service_progress_autosave.sql`

**Interfaces:**
- Produces: `public.save_service_progress(p_service_order_id uuid, p_before_photos text[], p_after_photos text[], p_signature_url text, p_technical_report text) RETURNS boolean` — os 4 últimos parâmetros têm `DEFAULT NULL`. Semântica: `NULL` mantém o campo; array (mesmo vazio) substitui; `''` limpa.

- [x] **Step 1: Escrever a migration**

Criar o arquivo com a função completa. Requisitos fixos:

- `LANGUAGE plpgsql SECURITY DEFINER SET search_path = public`.
- `v_uid := auth.uid()`; se `v_uid IS NULL` → `RAISE EXCEPTION 'Não autenticado'`.
- `v_is_admin := public.is_admin()`.
- `v_partner` = `SELECT p.id FROM public.partners p WHERE p.user_id = v_uid LIMIT 1`.
- Busca `v_status` da OS; se a OS não existir → `RAISE EXCEPTION 'OS não encontrada'`.
- Se **não** for admin:
  - `v_partner IS NULL` → `RAISE EXCEPTION 'Parceiro não encontrado'`.
  - Permissão = dono (`accepted_by = v_partner OR partner_id = v_partner`) **ou** membro da equipe (`EXISTS (SELECT 1 FROM public.service_team_members stm WHERE stm.service_order_id = p_service_order_id AND stm.partner_id = v_partner)`); sem permissão → `RAISE EXCEPTION 'Sem permissão para alterar esta OS'`.
  - `v_status <> 'in_progress'` → `RAISE EXCEPTION 'Serviço não está em andamento'`.
- `UPDATE public.service_orders SET` gravando **somente** `before_photos`, `after_photos`, `signature_url`, `technical_report`, `updated_at`, cada campo com `CASE WHEN p_x IS NULL THEN coluna ELSE p_x END`.
- `RETURN FOUND;`
- `GRANT EXECUTE ON FUNCTION public.save_service_progress(uuid, text[], text[], text, text) TO authenticated;`

- [x] **Step 2: Conferir a sintaxe sem aplicar**

Rodar um check local de parênteses/aspas: `Select-String -Path supabase\migrations\20261127000006_service_progress_autosave.sql -Pattern "CREATE OR REPLACE FUNCTION|GRANT EXECUTE"` deve retornar 2 linhas (função + grant).

- [x] **Step 3: `npx tsc --noEmit`**

Esperado: sem erros (a migration não é TS, mas o comando é o gate padrão do projeto).

- [x] **Step 4: Entregar a migration ao usuário**

Informar o caminho exato e que ela precisa ser rodada no SQL Editor **antes** da Task 3 ser testável no browser.

---

### Task 2: Lib de cliente do progresso do serviço

**Files:**
- Create: `src/lib/serviceProgress.ts`

**Interfaces:**
- Consumes: `supabase` de `@/lib/supabase`; `extractStoragePath(url, bucket)` de `@/lib/imageUtils`.
- Produces:
  ```ts
  export const SERVICE_PHOTOS_BUCKET = "service-order-photos";
  export interface ServiceProgressPayload {
    serviceOrderId: string;
    beforePhotos?: string[] | null;
    afterPhotos?: string[] | null;
    signatureUrl?: string | null;
    technicalReport?: string | null;
  }
  export function saveServiceProgress(payload: ServiceProgressPayload): Promise<{ ok: boolean; error: string | null }>;
  export function deleteServicePhotoFile(url: string): Promise<{ ok: boolean; error: string | null }>;
  ```

- [x] **Step 1: Criar `src/lib/serviceProgress.ts`**

`saveServiceProgress` chama `supabase.rpc("save_service_progress", { p_service_order_id, p_before_photos, p_after_photos, p_signature_url, p_technical_report })` e devolve `{ ok: !error, error: error?.message ?? null }` (nunca lança).

`deleteServicePhotoFile(url)`:
1. `extractStoragePath(url, SERVICE_PHOTOS_BUCKET)`; se `null` → `{ ok: false, error: "Não foi possível localizar o arquivo no storage" }`;
2. `supabase.storage.from(SERVICE_PHOTOS_BUCKET).remove([path])`;
3. devolve `{ ok: !error, error: error?.message ?? null }`.

- [x] **Step 2: `npx tsc --noEmit`**

Esperado: limpo.

---

### Task 3: Autosave + delete de foto na página do parceiro

**Files:**
- Modify: `app/parceiro/servicos/[orderId]/page.tsx`

**Interfaces:**
- Consumes: `saveServiceProgress`, `deleteServicePhotoFile`, `SERVICE_PHOTOS_BUCKET` de `@/lib/serviceProgress`; `signServiceOrderPhotoUrls` de `@/lib/imageUtils`.
- Produces: nada reutilizado fora da página (helper local `persist`).

- [x] **Step 1: Adicionar o estado e o helper `persist`**

- `const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");`
- `const persist = useCallback(async (partial: Omit<ServiceProgressPayload, "serviceOrderId">): Promise<{ ok: boolean; error: string | null }> => { ... }, [orderId])`:
  1. `setSaveState("saving")`;
  2. `const { ok, error } = await saveServiceProgress({ serviceOrderId: orderId, ...partial })`;
  3. se `!ok` → `toast.error(error || "Não foi possível salvar")` e `setSaveState("idle")` (a tela **não** descarta a alteração local);
  4. se `ok` → `setSaveState("saved")` e, após 2 s, voltar para `"idle"` (guardar o timer num `useRef` para não vazar timer no unmount);
  5. **retorna** `{ ok, error }` (o delete depende desse retorno para decidir se apaga o arquivo no Storage).

- [x] **Step 2: Reestruturar `uploadFiles` para acumular e persistir**

A assinatura atual é `uploadFiles(files, setter, viewSetter)` com `setter((prev) => [...prev, url])` — isso não permite saber o array final para persistir. Trocar por:

```ts
const uploadFiles = async (files: File[], kind: "before" | "after") => { ... }
```

Dentro:
1. `const stored = kind === "before" ? beforePhotos : afterPhotos;` e `const view = kind === "before" ? beforePhotoView : afterPhotoView;`
2. `const next = [...stored]; const nextView = [...view];`
3. para cada `file`: `compressImageToWebP(file, 200, 1280, 1280)` → path `so/${orderId}/${Date.now()}-${compressed.name}` → `supabase.storage.from(SERVICE_PHOTOS_BUCKET).upload(path, compressed)` → em caso de erro, `throw` (o `catch` já mostra "Erro ao enviar foto") → `getPublicUrl(path).publicUrl` → `next.push(publicUrl)` → `signServiceOrderPhotoUrls(supabase, [publicUrl])` → `nextView.push(signed[0] || publicUrl)`.
4. Ao final: `setBeforePhotos(next)` / `setAfterPhotos(next)` e `setBeforePhotoView(nextView)` / `setAfterPhotoView(nextView)` (conforme `kind`), **depois** `await persist({ beforePhotos: kind === "before" ? next : undefined, afterPhotos: kind === "after" ? next : undefined })`.
5. `toast.success("Foto adicionada")` e `setSaving(false)` no `finally`.

Ajustar `handleUpload` e `captureFrame` para a nova assinatura (`handleUpload(e, "before")` / `uploadFiles([file], "before")`). Os 4 `onChange` dos inputs passam a chamar `handleUpload(e, "before" | "after")`.

- [x] **Step 3: Persistir a assinatura**

- `endDraw`: depois de `setSignature(canvas.toDataURL("image/png"))` → `persist({ signatureUrl: dataUrl })`.
- `clearSignature`: `setSignature(null)` → `persist({ signatureUrl: "" })` (string vazia = limpar no banco).

- [x] **Step 4: Persistir o relatório com debounce**

- `const reportTimer = useRef<ReturnType<typeof setTimeout> | null>(null);`
- no `onChange` do textarea: `setReport(value)` e `if (reportTimer.current) clearTimeout(reportTimer.current); reportTimer.current = setTimeout(() => persist({ technicalReport: value }), 1200);`
- no cleanup do `useEffect` de unmount: `clearTimeout(reportTimer.current)`.

- [x] **Step 5: Implementar o delete de foto**

```ts
const handleDeletePhoto = async (url: string, kind: "before" | "after") => {
  if (!confirm("Apagar esta foto? Ela sai da OS e do storage.")) return;
  const stored = kind === "before" ? beforePhotos : afterPhotos;
  const next = stored.filter((u) => u !== url);
  const { ok, error } = await persist({
    beforePhotos: kind === "before" ? next : undefined,
    afterPhotos: kind === "after" ? next : undefined,
  });
  if (!ok) return;                       // banco não mudou → não apaga o arquivo
  // remove do estado local (lista e URLs assinadas)
  ...
  const del = await deleteServicePhotoFile(url);
  if (!del.ok) toast.warning("Foto removida da OS, mas o arquivo não pôde ser excluído do storage");
};
```

O `persist` precisa devolver `{ ok, error }` (não só `void`) — ajustar o Step 1 nesse sentido.

- [x] **Step 6: UI da lixeira e do indicador de salvo**

- Em cada miniatura (`beforePhotoView.map` / `afterPhotoView.map`), envolver o `<img>` num `div` relativo e adicionar o botão de lixeira (`Trash2`, canto superior direito, `bg-[#EF4444]`), **visível apenas quando `so.status === "in_progress"`**, com `onClick={() => handleDeletePhoto(url, kind)}`.
  Atenção: o `map` do preview itera sobre as URLs **assinadas**, mas o delete precisa da URL **original** (a que está no banco). Como `beforePhotoView` e `beforePhotos` mantêm a mesma ordem, buscar o original pelo índice: `beforePhotos[i]`.
- Indicador "Salvando…" / "✓ Salvo": no cabeçalho da página, junto do id da OS. `saveState === "saving"` → texto `Salvando…` em `text-white/50`; `saveState === "saved"` → `✓ Salvo` em `text-[#22c55e]`.

- [x] **Step 7: `npx tsc --noEmit`**

Esperado: limpo.

- [x] **Step 8: Verificação manual (após a Task 1 ter sido aplicada)**

1. Abrir `/parceiro/servicos/{id}` de uma OS `in_progress` → adicionar 1 foto → o indicador fica "Salvando…" e depois "✓ Salvo".
2. **Recarregar a página** → a foto continua na lista (prova do autosave).
3. Adicionar uma 2ª foto → recarregar → as duas continuam.
4. Apagar uma foto → confirmar → ela some da lista → recarregar → continua sumindo.
5. Assinatura → recarregar → continua lá. Relatório → digitar, esperar 1,5 s, recarregar → continua lá.
6. Concluir o serviço → `status = completed` → recarregar → o bloco de fotos some (comportamento atual) e uma nova tentativa de edição é recusada pelo banco.

---

### Task 4: Extrair a geração de OS para uma lib server-side

**Files:**
- Create: `src/lib/serviceOrderOS.ts`
- Modify: `app/api/partner/os/generate/route.ts`

**Interfaces:**
- Consumes: `createAdminSupabase` de `@/lib/supabase-admin`; `generateOSPDF`, `PDFOrder`, `PDFOrderItem`, `PDFCliente` de `@/lib/generateOSPDF`; `generatePartnerOSPDF` de `@/lib/generatePartnerOSPDF`.
- Produces:
  ```ts
  export interface ServiceOrderOSResult {
    bytes: Uint8Array;
    osType: "ar_consertos" | "partner" | "none";
  }
  export function generateServiceOrderOS(serviceOrderId: string): Promise<ServiceOrderOSResult>;
  ```
  Lança em caso de erro (a rota transforma em resposta HTTP).

- [x] **Step 1: Criar `src/lib/serviceOrderOS.ts`**

Mover de `app/api/partner/os/generate/route.ts` **sem alterar a lógica**:

1. buscar a OS com `createAdminSupabase()` e o `select` atual (sem embed de `partners`);
2. `ownerId = so.accepted_by || so.partner_id`; buscar `ownerPartner` (full_name, phone, email, address);
3. resolver a variante: `ar_consertos` → `"ar"`; `partner` → `"custom"` se o plano ativo for `premium`/`cortesia`, senão `"basic"`; `none` → se `os_generated_at` existe, manter o tipo já travado, senão gravar `os_type = "partner"` + `os_generated_at = now()` e usar a variante do plano;
4. resolver o branding: `ar_consertos` → `site_settings.primary_color` (fallback `#C9A84C`) e empresa "AR Consertos"; demais → `partner_warranty_templates` (só na variante `custom`) com fallback no `ownerPartner`;
5. gerar o PDF: `ar_consertos` → `generateOSPDF(pdfOrder, pdfCliente, AR_EMPRESA, { download: false })`; demais → `generatePartnerOSPDF({ variant, order: { ...so, partner: ownerPartner }, template })`;
6. devolver `{ bytes, osType }`.

A constante `AR_EMPRESA` (nome, cnpj, endereço, telefone, email, site) vai para a lib com os **mesmos valores** do route atual.

- [x] **Step 2: Refatorar a rota do parceiro**

`app/api/partner/os/generate/route.ts` passa a:
1. validar sessão (`getPartnerId()` via `partners.user_id = auth.uid()`);
2. `const isAdmin = await requireAdmin();`
3. carregar a OS (só `id`, `accepted_by`, `partner_id`) para checar dono/membro da equipe — **ou** chamar a lib e deixar a autorização dentro? **Manter a autorização na rota** (dono, membro ou admin) como está hoje;
4. `const { bytes } = await generateServiceOrderOS(serviceOrderId)`;
5. responder `new NextResponse(bytes, { headers: { "Content-Type": "application/pdf", "Content-Disposition": preview ? "inline; ..." : "attachment; ..." } })`.

O comportamento de `preview: true` (inline) e o download (attachment) permanecem iguais.

- [x] **Step 3: `npx tsc --noEmit`**

Esperado: limpo.

- [x] **Step 4: Verificação manual**

Com um parceiro logado, abrir uma OS `accepted`/`in_progress` e clicar em **Gerar OS** → o PDF baixa com o mesmo conteúdo de antes (mesma marca/variante). Comparar com o PDF gerado antes da refatoração.

- [x] **Step 5: Verificar a trava de `os_type = 'none'`**

Com uma OS de teste em `os_type = 'none'`, gerar a OS → conferir no banco que `os_type` passou a `'partner'` e `os_generated_at` foi gravado; gerar de novo → o tipo **não** muda mais.

---

### Task 5: Rota de geração de OS para o admin

**Files:**
- Create: `app/api/admin/os/generate/route.ts`

**Interfaces:**
- Consumes: `generateServiceOrderOS` de `@/lib/serviceOrderOS`; `createServerSupabase` de `@/lib/supabase-server`.
- Produces: `POST /api/admin/os/generate` com body `{ service_order_id: string; preview?: boolean }` → PDF (`attachment` por padrão, `inline` se `preview: true`).

- [x] **Step 1: Criar a rota**

Seguir o padrão de `app/api/admin/service-orders/[id]/cancel/route.ts`:

1. `createServerSupabase()` → `getUser()`; sem user → 401 "Não autenticado";
2. `supabase.rpc("is_admin")` !== `true` → 403 "Acesso restrito a administradores";
3. body sem `service_order_id` → 400;
4. `const { bytes } = await generateServiceOrderOS(service_order_id)`;
5. responder o PDF com `Content-Disposition` conforme `preview`;
6. `catch` → 500 "Erro ao gerar OS" + `console.error`.

- [x] **Step 2: `npx tsc --noEmit`**

Esperado: limpo.

- [x] **Step 3: Verificação manual**

Logado como admin, `POST /api/admin/os/generate` com o id de uma OS do parceiro → 200 + PDF válido. Sem sessão de admin → 403.

---

### Task 6: Lib de cliente para baixar a OS + botões "Abrir" e "Gerar OS" no admin

**Files:**
- Create: `src/lib/serviceOrderOSClient.ts`
- Modify: `app/private/parceiros/[id]/page.tsx`
- Modify: `app/private/parceiros/dashboard/page.tsx`

**Interfaces:**
- Consumes: rota `POST /api/admin/os/generate` (Task 5).
- Produces:
  ```ts
  export function downloadServiceOrderOS(
    serviceOrderId: string,
    opts?: { preview?: boolean }
  ): Promise<{ ok: boolean; error: string | null }>;
  ```
  Faz o POST, valida `res.ok` (lê o corpo JSON em caso de erro), cria `URL.createObjectURL(blob)`, dispara o download com o nome `os-{serviceOrderId}.pdf` e revoga a object URL.

- [x] **Step 1: Criar `src/lib/serviceOrderOSClient.ts`**

Implementar `downloadServiceOrderOS` conforme a interface acima. Em caso de `!res.ok`, extrair `error` do JSON (`{ error: string }`) e devolver `{ ok: false, error }`.

- [x] **Step 2: Ajustar `/private/parceiros/[id]/page.tsx` (tab Serviços)**

1. Incluir `os_type` e `scheduled_date` no `select` dos serviços (para decidir se o botão aparece).
2. Adicionar coluna **Ações** no `<thead>`/`<tbody>` da tabela de serviços:
   - botão **Abrir** → `Link href={`/private/parceiros/${partnerId}/os/${s.id}`}` (ícone `Eye` ou `FileText`);
   - botão **Gerar OS** → `onClick` chama `downloadServiceOrderOS(s.id)`, com `Loader2` enquanto gera e `toast.error` em caso de falha.
3. Mostrar o botão **Gerar OS** apenas quando `s.status !== "offered"` (OS com dono).

- [x] **Step 3: Ajustar `/private/parceiros/dashboard/page.tsx`**

Nos cards de serviço (mesma lista que já traz `so.id`, `so.status`, `so.partner_id || so.accepted_by`):
1. botão **Abrir** → `/private/parceiros/${so.partner_id || so.accepted_by}/os/${so.id}`;
2. botão **Gerar OS** → `downloadServiceOrderOS(so.id)`, só quando `so.status !== "offered"`.

- [x] **Step 4: `npx tsc --noEmit`**

Esperado: limpo.

- [x] **Step 5: Verificação manual**

Admin: `/private/parceiros/{id}` → "Abrir" abre `/private/parceiros/{id}/os/{osId}`; "Gerar OS" baixa o PDF. Idem no dashboard.

---

### Task 7: Adaptar a página admin da OS ao modelo novo

**Files:**
- Modify: `app/private/parceiros/[id]/os/[orderId]/page.tsx`

**Interfaces:**
- Consumes: `saveServiceProgress`, `deleteServicePhotoFile`, `SERVICE_PHOTOS_BUCKET` de `@/lib/serviceProgress`; `signServiceOrderPhotoUrls` de `@/lib/imageUtils`; `EquipeValoresSection` de `@/components/EquipeValoresSection` (prop `mode="admin"`); `downloadServiceOrderOS` de `@/lib/serviceOrderOSClient`.
- Produces: nada reutilizado fora da página.

- [x] **Step 1: Estender a interface `ServiceOrder`**

Adicionar: `before_photos: string[] | null`, `after_photos: string[] | null`, `signature_url: string | null`, `technical_report: string | null`, `os_type: string | null`, `os_generated_at: string | null`, `total: number | null`, `commission_percentage: number | null`, `commission_value: number | null`, `partner_value: number | null`, `payment_status: string | null`.

- [x] **Step 2: Carregar as fotos do modelo novo com URL assinada**

No `fetchOrder`:
1. `const beforeStored = data.before_photos || []` e `const afterStored = data.after_photos || []`;
2. `signServiceOrderPhotoUrls(supabase, beforeStored)` / `...afterStored` → `beforePhotoView` / `afterPhotoView`;
3. manter o estado `beforePhotos`/`afterPhotos` com as URLs **originais** (as que vão para o banco) e criar `beforePhotoView`/`afterPhotoView` com as assinadas — mesma separação de estado já usada na página do parceiro;
4. fallback legado: se `beforeStored`/`afterStored` estiverem vazias, usar as entradas de `data.photos` (JSONB legado) apenas para **exibição**, com o rótulo "Fotos (registro anterior)" — sem botão de apagar (o array legado não é editável por esta task).

- [x] **Step 3: Apagar foto (admin, qualquer status)**

`handleDeletePhoto(url, kind)`:
1. `confirm("Apagar esta foto? Ela sai da OS e do storage.")`;
2. `saveServiceProgress({ serviceOrderId: orderId, beforePhotos: next })` — o admin **sempre** pode (a RPC ignora o status para admin);
3. se `!ok` → `toast.error` e abortar;
4. `deleteServicePhotoFile(url)`; se falhar → `toast.warning("Foto removida da OS, mas o arquivo não pôde ser excluído do storage")`;
5. atualizar os estados locais.

O botão de lixeira aparece **sempre** (admin), inclusive com `status = completed`/`cancelled`.

- [x] **Step 4: Upload de foto do admin no path novo**

`uploadPhoto(file, type)`:
1. `compressImageToWebP(file, 150, 1280, 1280)` (de `@/lib/imageUtils`);
2. path `so/${orderId}/${Date.now()}-${compressed.name}`;
3. `supabase.storage.from(SERVICE_PHOTOS_BUCKET).upload(path, compressed)`;
4. `getPublicUrl(path).publicUrl` → **guardar a URL original** (não a assinada) no array;
5. `saveServiceProgress({ serviceOrderId: orderId, beforePhotos: next })` — o array final (original + nova);
6. assinar as URLs para exibição.

(Hoje a página grava na coluna legada `photos` com path `{orderId}/...` — isso passa a ser **substituído** pelo modelo novo.)

- [x] **Step 5: Relatório técnico e assinatura em modo leitura**

- Relatório: `order.technical_report` (fallback `order.tech_notes`), em `whitespace-pre-wrap`.
- Assinatura: `order.signature_url` (fallback `order.client_signature`) em `<img>` (ambos são data URL).

- [x] **Step 6: Botão "Gerar OS" + bloco de valores**

- No topo (junto do badge de status): botão **Gerar OS** → `downloadServiceOrderOS(orderId)`, com spinner durante o download.
- Bloco "Valores da OS": total (`formatBRL`), comissão (`%` e `R$`), ganho do parceiro, status do pagamento (`PAYMENT_STATUS_LABELS`), `os_type` (rótulos: `ar_consertos` → "A.R. Consertos", `partner` → "OS do Parceiro", `none` → "Sem OS") e `os_generated_at` (data/hora, quando existir).

- [x] **Step 7: Bloco Equipe e Valores (admin)**

Renderizar `<EquipeValoresSection serviceOrderId={orderId} mode="admin" />` — verificar a prop `fichaId` opcional no componente e passar só o que for obrigatório.

- [x] **Step 8: `npx tsc --noEmit`**

Esperado: limpo.

- [x] **Step 9: Verificação manual**

1. Admin abre a OS de um serviço `completed` → vê fotos antes/depois, relatório, assinatura e valores;
2. apaga uma foto → some da lista **e** some do bucket (conferir via Storage API);
3. admin sobe uma foto → o parceiro passa a vê-la em `/parceiro/servicos/{id}`;
4. admin clica em **Gerar OS** → PDF baixa.

---

### Task 8: Teste e2e do autosave + verificação final

**Files:**
- Create: `tests/autosave-fotos.spec.ts`

**Interfaces:**
- Consumes: app rodando em `PLAYWRIGHT_BASE_URL` (default `http://localhost:3000`), credenciais de `PLAYWRIGHT_PARCEIRO_EMAIL` / `PLAYWRIGHT_PARCEIRO_PASSWORD` (mesmo padrão de `tests/oferta-equipe.spec.ts`).
- Produces: teste e2e do ciclo add → reload → delete → reload.

- [x] **Step 1: Escrever o spec**

Seguir o padrão de `tests/oferta-equipe.spec.ts` (`loginAsParceiro`, `test.skip` quando as credenciais não existirem).

Cenário:
1. login como parceiro;
2. abrir a OS `in_progress` (a mesma usada nos testes existentes ou a primeira disponível em `/parceiro/servicos`);
3. `setInputFiles` no input de galeria "ANTES" com um PNG gerado em memória:
   `{ name: "foto-teste.png", mimeType: "image/png", buffer: Buffer.from("<base64 de 1x1>", "base64") }`;
4. esperar o toast "Foto adicionada" e o indicador "✓ Salvo";
5. `page.reload()` → esperar a miniatura da foto aparecer (contagem de `<img>` com `alt="antes"` maior que 0);
6. clicar na lixeira → confirmar (`page.on("dialog", d => d.accept())`) → esperar a miniatura sumir;
7. `page.reload()` → a miniatura continua ausente.

- [x] **Step 2: `npx tsc --noEmit`**

Esperado: limpo (o spec entra no typecheck do projeto).

- [x] **Step 3: Rodar o e2e (se houver credenciais)**

`npx playwright test tests/autosave-fotos.spec.ts` → esperado: passa com credenciais; sem credenciais, `test.skip` (sem falha).

- [x] **Step 4: Checklist final**

- [ ] `npx tsc --noEmit` limpo.
- [ ] `app/api/chat/route.ts` inalterado (`git diff --stat -- app/api/chat/route.ts` vazio).
- [ ] Nenhum `git add`/`git commit` executado.
- [ ] Migration `20261127000006_service_progress_autosave.sql` aplicada pelo usuário no SQL Editor.
- [ ] Migration `20261127000004_accept_offer_without_self_notification.sql` — confirmar se foi aplicada (badge do sino zera após aceitar oferta).
- [ ] Arquivos temporários (`tmp-*.js`, PDFs gerados na verificação) removidos.
