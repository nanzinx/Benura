import { clsx } from 'clsx';
import { cronometro, limiteDaPausa, minutos, segundosDesde } from '../formatos';
import type { SaudeRodizio } from '../tipos';
import { Cartao, ComoFunciona, Vazio } from '../ui/base';

/** [NOVO] Pausas: quem está em pausa agora (na URA e no Ativo), contra o limite, e o total do dia por tipo (só na URA). */
export function Pausas({ r, agora }: { r: SaudeRodizio; agora: number }) {
  const limites = r.pausasLimitesMin ?? {};
  const emPausa = (r.operadoresOnline ?? []).filter((u) => u.pausa).map((u) => {
    const seg = segundosDesde(u.desde, agora) ?? 0;
    const limite = limiteDaPausa(u.pausa, limites);
    return { ...u, seg, limite, excedido: limite != null ? seg - limite * 60 : null };
  }).sort((a, b) => (b.excedido ?? -Infinity) - (a.excedido ?? -Infinity) || b.seg - a.seg);
  const total = Object.entries(r.relatorio?.pausasMin ?? {}).sort((a, b) => b[1] - a[1]);

  return (
    <Cartao titulo="Pausas" extra={<span>{emPausa.length} em pausa agora</span>}>
      {emPausa.length ? (
        <ul className="mb-4 grid gap-2">
          {emPausa.map((p) => {
            const passou = p.excedido != null && p.excedido > 0;
            return (
              <li key={p.ramal} className={clsx('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2',
                passou ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200' : 'border-slate-200 dark:border-noite-700')}>
                <span className="font-semibold">{p.nome ?? p.ramal}</span>
                <span className="text-sm">{p.pausa}</span>
                <span className="ml-auto text-sm tabular-nums">
                  {cronometro(p.seg)}{p.limite != null && <span className="text-slate-500 dark:text-slate-400"> / {p.limite} min</span>}
                </span>
                {passou && <span className="w-full text-sm font-bold tabular-nums sm:w-auto">+{cronometro(p.excedido!)} acima do limite</span>}
              </li>
            );
          })}
        </ul>
      ) : <div className="mb-4"><Vazio>Ninguém em pausa agora.</Vazio></div>}
      <ComoFunciona texto={`Hoje na URA, por tipo${total.length ? ` (${minutos(total.reduce((t, [, m]) => t + m, 0))})` : ''}`}>
      {total.length ? (
        <dl className="grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-1 text-sm">
          {total.map(([tipo, min]) => {
            const limite = limiteDaPausa(tipo, limites);
            return [
              <dt key={`${tipo}-t`}>{tipo}</dt>,
              <dd key={`${tipo}-l`} className="text-right text-slate-500 dark:text-slate-400">{limite != null ? `limite ${limite} min` : 'sem limite'}</dd>,
              <dd key={`${tipo}-v`} className="text-right font-semibold tabular-nums">{minutos(min)}</dd>,
            ];
          })}
        </dl>
      ) : <p className="text-sm text-slate-500 dark:text-slate-400">Nenhuma pausa registrada hoje.</p>}
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        Limites: {Object.entries(limites).map(([k, v]) => `${k} ${v} min`).join(', ') || 'nenhum'} (src/config/pausas.js). O total conta enquanto o BenURA está rodando.
      </p>
      </ComoFunciona>
    </Cartao>
  );
}
