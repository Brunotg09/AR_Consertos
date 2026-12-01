/**
 * Baixa o PDF da OS de um serviço pelo endpoint admin.
 * Usado nas telas de serviço do parceiro (/private/parceiros/...).
 */
export async function downloadServiceOrderOS(
  serviceOrderId: string,
  opts?: { preview?: boolean }
): Promise<{ ok: boolean; error: string | null }> {
  try {
    const res = await fetch("/api/admin/os/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service_order_id: serviceOrderId,
        preview: opts?.preview === true,
      }),
    });

    if (!res.ok) {
      let message = "Não foi possível gerar a OS";
      try {
        const data = await res.json();
        if (data?.error) message = data.error;
      } catch {
        // corpo não-JSON
      }
      return { ok: false, error: message };
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `os-${serviceOrderId}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // dá tempo pro navegador iniciar o download antes de revogar
    setTimeout(() => URL.revokeObjectURL(url), 2000);

    return { ok: true, error: null };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Não foi possível gerar a OS",
    };
  }
}
