"use client";

import { supabase } from "@/lib/supabase";
import { Loader2, Star } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

interface ServiceData {
  id: string;
  client_name: string;
  category: string | null;
  total: number;
  completed_at: string | null;
  status: string;
  rating: number | null;
  review: string | null;
  rated_at: string | null;
}

const LABELS = ["Péssimo", "Ruim", "Regular", "Bom", "Excelente"];
const QUICK = [
  { label: "Pontual", text: "foi pontual" },
  { label: "Bem feito", text: "o serviço foi bem feito" },
  { label: "Atencioso", text: "o atendimento foi atencioso" },
  { label: "Preço justo", text: "o preço foi justo" },
  { label: "Limpo e organizado", text: "deixou tudo limpo e organizado" },
];

/* junta os botões marcados numa frase só */
const composeSentence = (labels: string[]) => {
  const parts = labels.map((l) => QUICK.find((q) => q.label === l)!.text);
  if (parts.length === 0) return "";
  const joined =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}`;
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
};
const MAX_REVIEW = 1000;
const GOLD = "#C9A84C";
const BODY_FONT = '"Barlow Semi Condensed", system-ui, sans-serif';

const CSS = `
@keyframes avl-pop { from { opacity: 0; transform: translateY(14%); } to { opacity: 1; transform: none; } }
@keyframes avl-star { 0% { transform: scale(1); } 40% { transform: scale(1.35) rotate(-8deg); } 100% { transform: scale(1); } }
@keyframes avl-stamp {
  from { opacity: 0; transform: rotate(-9deg) scale(1.9); }
  55% { opacity: 1; }
  to { opacity: 1; transform: rotate(-9deg) scale(1); }
}
@keyframes avl-rise { 0%, 100% { transform: scaleY(.3); } 50% { transform: scaleY(1); } }
.avl-pop { animation: avl-pop .18s ease-out; }
.avl-star { animation: avl-star .3s ease-out; }
.avl-stamp { animation: avl-stamp .35s cubic-bezier(.2,.9,.3,1) both; }
.avl-rise { transform-origin: bottom; animation: avl-rise 1s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .avl-pop, .avl-star, .avl-stamp, .avl-rise { animation: none !important; }
}
`;

/* borda picotada do lado esquerdo da ficha */
const slipMask: React.CSSProperties = {
  WebkitMask: "radial-gradient(circle 8px at 0 13px, #0000 97%, #000) 0 0 / 100% 26px repeat-y",
  mask: "radial-gradient(circle 8px at 0 13px, #0000 97%, #000) 0 0 / 100% 26px repeat-y",
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-black text-white" style={{ fontFamily: BODY_FONT }}>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Barlow+Semi+Condensed:wght@400;500;600&display=swap"
      />
      <style>{CSS}</style>
      {children}
    </div>
  );
}

function Split({ left, right }: { left: React.ReactNode; right?: React.ReactNode }) {
  return (
    <main className="mx-auto grid min-h-screen w-full max-w-[1280px] lg:grid-cols-[1fr_1fr]">
      <section className="flex flex-col justify-between gap-12 px-6 pb-8 pt-10 sm:px-10 lg:px-12 lg:py-12">
        {left}
      </section>
      {right && (
        <section className="flex items-center pb-10 pr-6 sm:pr-10 lg:py-12 lg:pl-0 lg:pr-12">
          {right}
        </section>
      )}
    </main>
  );
}

function Row({ k, v, big }: { k: string; v: React.ReactNode; big?: boolean }) {
  return (
    <div className="flex items-baseline gap-3 py-2.5">
      <dt className="text-base text-white/55">{k}</dt>
      <span aria-hidden className="mb-1 flex-1 border-b-2 border-dotted border-white/25" />
      <dd
        className={`text-right ${
          big ? "font-bebas text-3xl leading-none" : "text-lg font-medium text-white"
        }`}
        style={big ? { color: GOLD } : undefined}
      >
        {v}
      </dd>
    </div>
  );
}

function Slip({ children, stamp }: { children: React.ReactNode; stamp?: boolean }) {
  return (
    <div
      className="relative w-full max-w-xl py-10 pl-14 pr-7 text-black sm:py-12 sm:pl-20 sm:pr-10"
      style={{ ...slipMask, backgroundColor: GOLD }}
    >
      <span
        aria-hidden
        className="absolute bottom-4 left-8 top-4 border-l-2 border-dashed border-black/45 sm:left-11"
      />
      {stamp && (
        <span
          aria-hidden
          className="avl-stamp absolute right-4 top-5 border-4 border-[#9a0010] px-2.5 pb-0.5 pt-1 font-bebas text-2xl leading-none tracking-wide text-[#9a0010]"
        >
          Avaliado
        </span>
      )}
      {children}
    </div>
  );
}

/* estrelas grandes do hero (sobre o preto) */
function HeroStars({
  active,
  rating,
  onPick,
  onHover,
  onLeave,
}: {
  active: number;
  rating: number;
  onPick: (n: number) => void;
  onHover: (n: number) => void;
  onLeave: () => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Nota de 1 a 5"
      onMouseLeave={onLeave}
      className="flex w-full max-w-sm justify-between"
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= active;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} de 5, ${LABELS[n - 1]}`}
            onClick={() => onPick(n)}
            onMouseEnter={() => onHover(n)}
            className="p-1 transition-transform duration-100 hover:scale-110 focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-white sm:p-1.5"
          >
            <Star
              key={rating === n ? `s${n}-${rating}` : `s${n}`}
              className={`h-11 w-11 sm:h-14 sm:w-14 ${rating === n ? "avl-star" : ""} ${
                on
                  ? "fill-[#C9A84C] text-[#C9A84C] drop-shadow-[0_0_18px_rgba(201,168,76,0.55)]"
                  : "fill-transparent text-white/25"
              }`}
              strokeWidth={1.5}
            />
          </button>
        );
      })}
    </div>
  );
}

/* estrelas pequenas somente leitura (sobre o dourado) */
function SlipStars({ value }: { value: number }) {
  return (
    <div role="img" aria-label={`Nota ${value} de 5`} className="flex justify-between">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`h-11 w-11 sm:h-12 sm:w-12 ${
            n <= value ? "fill-white text-white" : "fill-transparent text-white/60"
          }`}
          strokeWidth={2}
        />
      ))}
    </div>
  );
}

export default function AvaliarPage() {
  const router = useRouter();
  const params = useParams();
  const token = params?.token as string | undefined;

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [service, setService] = useState<ServiceData | null>(null);
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [review, setReview] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [autoText, setAutoText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (!token) {
      setError("Token de avaliação não informado");
      setLoading(false);
      return;
    }
    fetchService(token);
  }, [token]);

  const fetchService = async (ratingToken: string) => {
    try {
      const { data, error: err } = await supabase.rpc(
        "get_service_order_by_rating_token",
        { p_rating_token: ratingToken }
      );

      if (err || !data || data.length === 0) {
        throw new Error("Link de avaliação inválido ou expirado");
      }

      const so = data[0];

      if (so.status !== "completed") {
        throw new Error("Apenas serviços concluídos podem ser avaliados");
      }

      if (so.rated_at) {
        setSuccess(true);
        setService(so as unknown as ServiceData);
        setLoading(false);
        return;
      }

      setService(so as unknown as ServiceData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar serviço");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!token || rating === 0) return;
    setSubmitting(true);
    setError(null);

    try {
      const { error: err } = await supabase.rpc("submit_service_rating_public", {
        p_rating_token: token,
        p_rating: rating,
        p_review: review.trim() || null,
      });

      if (err) throw err;

      setService((prev) =>
        prev ? { ...prev, rating, review: review.trim() || null } : prev
      );
      setSuccess(true);
      toast.success("Avaliação enviada");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao enviar");
    } finally {
      setSubmitting(false);
    }
  };

  const toggleTag = (label: string) => {
    const nextTags = tags.includes(label)
      ? tags.filter((t) => t !== label)
      : [...tags, label];
    const nextAuto = composeSentence(nextTags);

    let base = review;
    if (autoText && base.includes(autoText)) {
      base = base.replace(autoText, nextAuto);
    } else if (nextAuto) {
      base = base.trim() ? `${base.trim()} ${nextAuto}` : nextAuto;
    }

    setTags(nextTags);
    setAutoText(nextAuto);
    setReview(base.replace(/\s{2,}/g, " ").trim().slice(0, MAX_REVIEW));
  };

  const fmtCurrency = (v: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);

  const fmtDate = (d: string | null) =>
    d
      ? new Date(d).toLocaleDateString("pt-BR", {
          day: "2-digit",
          month: "long",
          year: "numeric",
        })
      : null;

  const ledger = (s: ServiceData) => (
    <dl className="max-w-md border-t-2 border-white/80 pt-1">
      <Row k="Cliente" v={s.client_name} />
      <Row k="Serviço" v={s.category ?? "Serviço"} />
      {s.completed_at && <Row k="Concluído em" v={fmtDate(s.completed_at)} />}
      <Row k="Garantia" v="90 dias" />
      <Row k="Total" v={fmtCurrency(s.total)} big />
    </dl>
  );

  const goldBtn =
    "bg-[#C9A84C] px-7 py-3 font-bebas text-2xl tracking-wide text-black transition hover:brightness-110 active:translate-y-px focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-white";

  const heroSize = "clamp(3rem, 6.5vw, 6rem)";

  /* ---------- Carregando ---------- */
  if (loading) {
    return (
      <Shell>
        <div className="flex min-h-screen items-center justify-center" role="status" aria-label="Carregando">
          <div className="flex h-16 items-end gap-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className="avl-rise block w-3"
                style={{ height: `${(i + 1) * 20}%`, background: GOLD, animationDelay: `${i * 0.12}s` }}
              />
            ))}
          </div>
        </div>
      </Shell>
    );
  }

  /* ---------- Erro ---------- */
  if (error && !service) {
    return (
      <Shell>
        <Split
          left={
            <>
              <div>
                <h1 className="font-bebas leading-[0.9] text-white" style={{ fontSize: heroSize }}>
                  Avaliação indisponível
                </h1>
                <p className="mt-6 max-w-md text-xl leading-snug text-white">{error}.</p>
                <p className="mt-2 max-w-md text-lg text-white/55">
                  Peça um novo link a quem atendeu você.
                </p>
              </div>
              <div>
                <button onClick={() => router.push("/")} className={goldBtn}>
                  Voltar ao início
                </button>
              </div>
            </>
          }
        />
      </Shell>
    );
  }

  /* ---------- Enviado ---------- */
  if (success && service) {
    const r = service.rating ?? 0;
    return (
      <Shell>
        <Split
          left={
            <>
              <div>
                <h1 className="font-bebas leading-[0.9] text-white" style={{ fontSize: heroSize }}>
                  Obrigado.
                </h1>
                <p className="mt-5 max-w-md text-xl leading-snug text-white/70">
                  Recebemos sua nota. Ela ajuda o próximo cliente a escolher.
                </p>
              </div>
              <div className="space-y-6">
                {ledger(service)}
                <button onClick={() => router.push("/")} className={goldBtn}>
                  Voltar ao início
                </button>
              </div>
            </>
          }
          right={
            <Slip stamp>
              <h2 className="font-bebas text-3xl leading-none">Sua nota</h2>
              <div className="mt-4">
                <SlipStars value={r} />
              </div>
              <h3 className="mt-7 font-bebas text-xl leading-none">Comentário</h3>
              <p className="mt-2 min-h-[110px] whitespace-pre-wrap break-words bg-black p-4 text-lg leading-snug text-white">
                {service.review ?? <span className="text-white/40">Sem comentário.</span>}
              </p>
            </Slip>
          }
        />
      </Shell>
    );
  }

  if (!service) return null;

  const active = hoverRating || rating;

  /* ---------- Formulário ---------- */
  return (
    <Shell>
      <Split
        left={
          <>
            <div>
              <h1
                className="font-bebas leading-[0.92] text-white"
                style={{ fontSize: heroSize }}
              >
                Sua nota
                <br />
                vale ouro.
              </h1>
              <p className="mt-4 text-2xl text-white/80">Como ficou o serviço?</p>

              <div className="mt-6">
                <HeroStars
                  active={active}
                  rating={rating}
                  onPick={setRating}
                  onHover={setHoverRating}
                  onLeave={() => setHoverRating(0)}
                />
              </div>

              <div className="mt-3 flex h-10 items-center" aria-live="polite">
                {active ? (
                  <span
                    key={active}
                    className="avl-pop font-bebas text-4xl leading-none"
                    style={{ color: GOLD }}
                  >
                    {LABELS[active - 1]}
                  </span>
                ) : (
                  <span className="text-lg text-white/55">Toque nas estrelas para avaliar.</span>
                )}
              </div>
            </div>
            {ledger(service)}
          </>
        }
        right={
          <Slip>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="font-bebas text-5xl leading-none">Quer contar mais?</h2>
              <span className="shrink-0 text-lg text-black/65">opcional</span>
            </div>

            <p className="mt-5 text-xl text-black/80">Toque para adicionar ao comentário:</p>
            <div className="mt-3 flex flex-wrap gap-2.5">
              {QUICK.map(({ label: q }) => {
                const on = tags.includes(q);
                return (
                  <button
                    key={q}
                    type="button"
                    onClick={() => toggleTag(q)}
                    aria-pressed={on}
                    className={`border-2 border-black px-4 py-2 text-xl font-medium transition-colors focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-black ${
                      on ? "bg-black text-[#C9A84C]" : "bg-transparent text-black hover:bg-black/10"
                    }`}
                  >
                    {q}
                  </button>
                );
              })}
            </div>

            <div className="relative mt-6">
              <label htmlFor="review" className="mb-2 block font-bebas text-3xl leading-none">
                Comentário
              </label>
              <textarea
                id="review"
                value={review}
                onChange={(e) => setReview(e.target.value)}
                rows={6}
                maxLength={MAX_REVIEW}
                placeholder="Escreva com suas palavras como foi o atendimento e o resultado."
                className="block w-full resize-none bg-black px-5 pb-10 pt-5 text-xl leading-snug text-white placeholder:text-white/40 focus:outline focus:outline-4 focus:outline-offset-2 focus:outline-black"
              />
              <span className="pointer-events-none absolute bottom-3 right-4 text-base tabular-nums text-white/50">
                {review.length}/{MAX_REVIEW}
              </span>
            </div>

            <button
              onClick={handleSubmit}
              disabled={submitting || rating === 0}
              className="mt-7 flex w-full items-center justify-center gap-3 bg-black py-5 font-bebas text-4xl tracking-wide text-[#C9A84C] transition hover:bg-neutral-900 active:translate-y-px focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-black disabled:cursor-not-allowed disabled:bg-black/15 disabled:text-black/45"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-7 w-7 animate-spin" /> Enviando…
                </>
              ) : rating === 0 ? (
                "Escolha uma nota"
              ) : (
                "Enviar avaliação"
              )}
            </button>

            {error && (
              <p
                role="alert"
                className="mt-5 border-l-4 border-[#9a0010] bg-black px-4 py-3 text-lg text-white"
              >
                {error}
              </p>
            )}

            <p className="mt-5 text-lg text-black/75">
              Sua avaliação pode ser exibida publicamente.
            </p>
          </Slip>
        }
      />
    </Shell>
  );
}