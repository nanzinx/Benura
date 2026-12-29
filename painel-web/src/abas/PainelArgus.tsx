/**
 * [NOVO] Painel ARGUS (era Operadores online e Receptivo URA): a tela da Argus com o Receptivo URA e os grupos do Ativo (sem o Digital
 * nem as contas de teste). Estado com as cores da Argus, tempo no status correndo a cada segundo,
 * filtros por estado, local e grupo, busca e duas visões: todos juntos (a tabela da Argus, que
 * classifica pela coluna clicada) ou em blocos por grupo.
 */

import { clsx } from 'clsx';
import { ArrowDown, ArrowUp, ArrowUpDown, Clock, Headset, Lock, Search, UsersRound, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AcoesAtendente } from '../componentes/AcoesAtendente';
import { AlocarTodosNoAtivo } from '../componentes/AlocarTodosNoAtivo';
import { Deslogados } from '../componentes/Deslogados';
import { Pausas } from '../componentes/Pausas';
import { StatusUra } from '../componentes/StatusUra';
import { useMetricasHoje, useVisao } from '../dados';
import { cronometro, horaCurta, limiteDaPausa, segundosDesde } from '../formatos';
import {
  classificar, contarPorTom, filtrarOperadores, gruposDaLista, NOMES_DOS_TONS, ordenarPorGrupo, origemDaLigacao,
  proximaOrdem, tomDoEstado, type Coluna, type Filtro, type Ordem, type TomDoEstado,
} from '../operadores-online';
import { textoDaSaida } from '../saida-da-ura';
import type { OperadorNaUra, OperadorOnline } from '../tipos';
import { Cartao, Esqueleto, Segmentado, Selo, Vazio } from '../ui/base';
import { DEFINICOES } from './Visao';

function useAgora() {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return agora;
}

/** Cores de cada estado (as da Argus, em versão clara e escura). */
const COR: Record<TomDoEstado, { pilula: string; barra: string; ponto: string; cartao: string }> = {
  livre: {
    pilula: 'bg-emerald-100 text-emerald-800 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/30',
    barra: 'bg-emerald-500', ponto: 'bg-emerald-500', cartao: 'text-emerald-600 dark:text-emerald-400',
  },
  atendimento: {
    pilula: 'bg-rose-100 text-rose-800 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/30',
    barra: 'bg-rose-500', ponto: 'bg-rose-500', cartao: 'text-rose-600 dark:text-rose-400',
  },
  pausa: {
    pilula: 'bg-amber-100 text-amber-900 ring-amber-600/25 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/30',
    barra: 'bg-amber-400', ponto: 'bg-amber-400', cartao: 'text-amber-600 dark:text-amber-400',
  },
  outro: {
    pilula: 'bg-lime-100 text-lime-900 ring-lime-700/25 dark:bg-lime-500/15 dark:text-lime-300 dark:ring-lime-400/30',
    barra: 'bg-lime-600', ponto: 'bg-lime-600', cartao: 'text-lime-700 dark:text-lime-400',
  },
};

const TONS: TomDoEstado[] = ['livre', 'atendimento', 'pausa', 'outro'];

const iniciais = (nome: string | null, ramal: string) =>
  (nome ? nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') : ramal.slice(-2));

function Estado({ o }: { o: OperadorOnline }) {
  const tom = tomDoEstado(o);
  return (
    <span className={clsx('inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ring-1 ring-inset', COR[tom].pilula)}>
      <span className={clsx('relative flex size-2 shrink-0')}>
        {tom === 'atendimento' && <span className={clsx('absolute inline-flex size-full animate-ping rounded-full opacity-60', COR[tom].ponto)} />}
        <span className={clsx('relative inline-flex size-2 rounded-full', COR[tom].ponto)} />
      </span>
      <span className="min-w-0 break-words sm:truncate">{o.estado ?? NOMES_DOS_TONS[tom]}</span>
    </span>
  );
}

function Origem({ o }: { o: OperadorOnline }) {
  const texto = origemDaLigacao(o);
  if (!texto) return <span className="text-slate-400">—</span>;
  const preditivo = /preditiv/i.test(texto);
  return (
    <span className={clsx('rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide',
      preditivo ? 'bg-azul-50 text-azul-700 dark:bg-azul-500/15 dark:text-azul-300' : 'bg-slate-100 text-slate-600 dark:bg-noite-800 dark:text-slate-300')}>
      {texto}
    </span>
  );
}

function Avatar({ o }: { o: OperadorOnline }) {
  const tom = tomDoEstado(o);
  return (
    <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-600 dark:bg-noite-800 dark:text-slate-300">
      {iniciais(o.nome, o.ramal)}
      <span className={clsx('absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-white dark:ring-noite-900', COR[tom].ponto)} />
    </span>
  );
}

/** Tempo no status: correndo, e mais forte quando passa de 10 min (pausa longa, ligação longa). */
function Tempo({ o, agora }: { o: OperadorOnline; agora: number }) {
  const s = segundosDesde(o.desde, agora);
  if (s == null) return <span className="text-slate-400">—</span>;
  const longo = s >= 600 && tomDoEstado(o) !== 'livre';
  return <span className={clsx('font-mono text-sm tabular-nums', longo ? 'font-bold text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200')}>{cronometro(s)}</span>;
}

/** Um estado do resumo: a cor, quantos e o nome. Clicar filtra a lista. */
function Contador({ tom, valor, alerta, ativo, apagado, aoClicar }: { tom: TomDoEstado; valor: number; alerta?: string; ativo: boolean; apagado: boolean; aoClicar: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={ativo}
      title={ativo ? 'Mostrar todos' : `Ver só: ${NOMES_DOS_TONS[tom].toLowerCase()}`}
      onClick={aoClicar}
      className={clsx('flex min-w-0 cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-noite-800',
        ativo && 'bg-azul-50 ring-1 ring-azul-300 dark:bg-noite-800 dark:ring-azul-400', apagado && 'opacity-50')}
    >
      <span className={clsx('text-3xl leading-none font-bold tabular-nums', valor ? COR[tom].cartao : 'text-slate-300 dark:text-noite-600')}>{valor}</span>
      <span className="min-w-0 text-sm leading-tight font-medium text-slate-600 dark:text-slate-300">
        {NOMES_DOS_TONS[tom]}
        {alerta && <span className="block text-xs font-semibold text-red-700 dark:text-red-300">{alerta}</span>}
      </span>
    </button>
  );
}

/** Barra com a proporção de cada estado. */
function BarraDeEstados({ lista, className = 'w-24' }: { lista: OperadorOnline[]; className?: string }) {
  const c = contarPorTom(lista);
  const total = lista.length || 1;
  return (
    <div className={clsx('flex h-1.5 gap-px overflow-hidden rounded-full bg-slate-100 dark:bg-noite-800', className)} aria-hidden>
      {TONS.map((t) => c[t] ? <span key={t} className={COR[t].barra} style={{ width: `${(c[t] / total) * 100}%` }} /> : null)}
    </div>
  );
}

/** Menu ⋮ de cada pessoa: trazer para a URA, mandar para o Ativo, pausar, deslogar… */
function Acoes({ o }: { o: OperadorOnline }) {
  return <AcoesAtendente a={{ ramal: o.ramal, nome: o.nome, onde: o.local, classe: o.classe, pausa: o.pausa, travado: o.travado, noRodizio: o.noRodizio, fixo: o.fixo, fixoPainel: o.fixoPainel }} />;
}

/** Fixo e travado à mão. */
function Marcas({ o }: { o: OperadorOnline }) {
  return (
    <>
      {o.fixo && <span title={o.fixoPainel ? `Fixo na URA desde ${new Date(o.fixoPainel.desde).toLocaleDateString('pt-BR')}${o.fixoPainel.equipe ? `, equipe de ${o.fixoPainel.equipe}` : ''}` : 'Fixo na URA pela configuração ou pela equipe'} className="ml-2 rounded-md bg-amarelo-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-200">Fixo</span>}
      {o.travado && (
        <span title={`Travado ${o.travado === 'ura' ? 'na URA' : 'no Ativo'} à mão: o rodízio não mexe até liberar`}
          className="ml-2 inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-noite-800 dark:text-slate-200">
          <Lock className="size-3" aria-hidden />Travado
        </span>
      )}
    </>
  );
}

type NaUra = Map<string, OperadorNaUra>;

/** Embaixo do estado de cada livre na URA: quanto falta para voltar ao Ativo, ou por que não volta. */
function Saida({ o, naUra, agora }: { o: OperadorOnline; naUra: NaUra; agora: number }) {
  const u = o.local === 'ura' && o.classe === 'livre' ? naUra.get(o.ramal) : undefined;
  const saida = u && textoDaSaida(u.saida, u.livreDesde, agora);
  if (!saida) return null;
  return (
    <span title={saida.dica} className={clsx('mt-0.5 block cursor-help text-xs font-medium tabular-nums',
      saida.tom === 'alerta' ? 'text-amber-700 dark:text-amber-300' : saida.tom === 'info' ? 'text-azul-700 dark:text-azul-300' : 'text-slate-500 dark:text-slate-400')}>
      {saida.texto}
    </span>
  );
}

/** Um número da URA, na linha de baixo do resumo. */
function Numero({ valor, texto, dica }: { valor: ReactNode; texto: string; dica: string }) {
  return (
    <span title={dica} className="cursor-help whitespace-nowrap">
      <b className="font-semibold text-slate-800 tabular-nums dark:text-slate-100">{valor}</b> {texto}
    </span>
  );
}

function Linha({ o, agora, naUra }: { o: OperadorOnline; agora: number; naUra: NaUra }) {
  const tom = tomDoEstado(o);
  return (
    <li className="relative grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-slate-50 sm:grid-cols-[minmax(0,2.2fr)_minmax(0,1.6fr)_90px_100px_36px] dark:hover:bg-noite-800/60">
      <span className={clsx('absolute inset-y-2 left-0 w-1 rounded-r', COR[tom].barra)} aria-hidden />
      <div className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
        <Avatar o={o} />
        <div className="min-w-0">
          <div className="truncate font-semibold">{o.nome ?? `Ramal ${o.ramal}`}<Marcas o={o} /></div>
          <div className="truncate text-xs text-slate-500 dark:text-slate-400">
            Ramal {o.ramal}
          </div>
        </div>
      </div>
      <div className="col-span-3 flex min-w-0 items-center justify-between gap-2 sm:col-span-1 sm:block">
        <div className="min-w-0"><Estado o={o} /><Saida o={o} naUra={naUra} agora={agora} /></div>
        <span className="sm:hidden"><Origem o={o} /></span>
      </div>
      <div className="hidden sm:block"><Tempo o={o} agora={agora} /></div>
      <div className="hidden sm:block"><Origem o={o} /></div>
      <div className="col-start-3 row-start-1 flex items-center justify-end gap-1 sm:col-start-auto sm:row-start-auto">
        <span className="sm:hidden"><Tempo o={o} agora={agora} /></span>
        <Acoes o={o} />
      </div>
    </li>
  );
}

function Cabecalho() {
  return (
    <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.6fr)_90px_100px_36px] gap-x-3 border-b border-slate-200 px-4 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 sm:grid dark:border-noite-700 dark:text-slate-400">
      <span>Operador</span><span>Estado</span><span>Tempo</span><span>Origem</span><span className="sr-only">Ações</span>
    </div>
  );
}

const COLUNAS: { id: Exclude<Coluna, 'argus'>; texto: string; classe: string }[] = [
  { id: 'nome', texto: 'Operador', classe: '' },
  { id: 'grupo', texto: 'Grupo', classe: 'hidden w-56 md:table-cell' },
  { id: 'estado', texto: 'Estado', classe: 'w-30 sm:w-52' },
  { id: 'tempo', texto: 'Tempo', classe: 'w-18 sm:w-28' },
  { id: 'origem', texto: 'Origem', classe: 'hidden w-32 md:table-cell' },
];

/** Todos juntos, como na Argus. Clicar no cabeçalho classifica por ele. */
function TabelaUnica({ itens, agora, naUra, ordem, aoOrdenar }: { itens: OperadorOnline[]; agora: number; naUra: NaUra; ordem: Ordem; aoOrdenar: (c: Coluna) => void }) {
  return (
    <table className="w-full table-fixed border-collapse text-sm">
      <thead>
        <tr className="border-b border-slate-200 dark:border-noite-700">
          {COLUNAS.map((c) => {
            const ativa = ordem.coluna === c.id;
            // Tempo: a primeira classificação é a do maior para o menor.
            const desce = c.id === 'tempo' ? !ordem.inverso : ordem.inverso;
            const Seta = !ativa ? ArrowUpDown : desce ? ArrowDown : ArrowUp;
            return (
              <th key={c.id} scope="col" aria-sort={ativa ? (desce ? 'descending' : 'ascending') : undefined} className={clsx('p-0 text-left', c.classe)}>
                <button type="button" onClick={() => aoOrdenar(c.id)}
                  className={clsx('flex w-full cursor-pointer items-center gap-1.5 py-2.5 pr-1 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-noite-800', c.id === 'nome' ? 'pl-4' : 'pl-1 sm:pl-3',
                    ativa ? 'text-azul-700 dark:text-azul-300' : 'text-slate-600 dark:text-slate-300')}>
                  <span className="truncate">{c.texto}</span>
                  <Seta className={clsx('size-3.5 shrink-0', !ativa && 'hidden opacity-40 sm:block')} aria-hidden />
                </button>
              </th>
            );
          })}
          <th scope="col" className="w-10 sm:w-14"><span className="sr-only">Ações</span></th>
        </tr>
      </thead>
      <tbody>
        {itens.map((o) => (
          <tr key={o.ramal} className="border-b border-slate-100 transition-colors last:border-0 hover:bg-slate-50 dark:border-noite-800 dark:hover:bg-noite-800/60">
            <td className="relative py-3 pr-2 pl-4">
              <span className={clsx('absolute inset-y-2 left-0 w-1 rounded-r', COR[tomDoEstado(o)].barra)} aria-hidden />
              <div className="flex items-center gap-3">
                <span className="hidden sm:block"><Avatar o={o} /></span>
                <div className="min-w-0">
                  <div className="font-semibold break-words sm:truncate">{o.nome ?? `Ramal ${o.ramal}`}<Marcas o={o} /></div>
                  <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                    <span className="md:hidden">{o.grupo}</span><span className="hidden md:inline">Ramal {o.ramal}</span>
                  </div>
                </div>
              </div>
            </td>
            <td className="hidden truncate px-3 py-3 text-slate-600 md:table-cell dark:text-slate-300">{o.grupo ?? '—'}</td>
            <td className="px-1 py-3 sm:px-3"><Estado o={o} /><Saida o={o} naUra={naUra} agora={agora} /></td>
            <td className="px-1 py-3 whitespace-nowrap sm:px-3"><Tempo o={o} agora={agora} /></td>
            <td className="hidden px-3 py-3 md:table-cell"><Origem o={o} /></td>
            <td className="py-1 pr-1 text-right sm:pr-3"><Acoes o={o} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PainelArgus() {
  const { data: v } = useVisao();
  const { data: m } = useMetricasHoje();
  const agora = useAgora();
  const [filtro, setFiltro] = useState<Filtro>({ busca: '', tom: null, local: 'todos', grupo: null });
  const [visao, setVisao] = useState<'juntos' | 'grupo'>('juntos');
  const [ordem, setOrdem] = useState<Ordem>({ coluna: 'argus', inverso: false });
  const r = v?.servicos.rodizio.dados;
  const todos = r?.operadoresOnline;
  const naUra: NaUra = useMemo(() => new Map((r?.uraAgora ?? []).map((u) => [u.ramal, u])), [r]);
  const lista = useMemo(() => todos ?? [], [todos]);
  const contagem = useMemo(() => contarPorTom(filtrarOperadores(lista, { ...filtro, tom: null })), [lista, filtro]);
  const visiveis = useMemo(() => {
    const filtrados = filtrarOperadores(lista, filtro);
    return visao === 'juntos' ? classificar(filtrados, ordem) : ordenarPorGrupo(filtrados);
  }, [lista, filtro, visao, ordem]);
  const grupos = useMemo(() => gruposDaLista(lista), [lista]);
  const porGrupo = useMemo(() => gruposDaLista(visiveis).map((g) => ({ ...g, itens: visiveis.filter((o) => (o.grupo ?? '—') === g.grupo) })), [visiveis]);

  if (!v) return <Esqueleto className="h-96 w-full" />;
  if (!r || !todos) {
    return <Cartao titulo="Painel ARGUS"><Vazio>O rodízio não está respondendo (ou a automação está desligada). Veja a aba Serviços.</Vazio></Cartao>;
  }

  const estourando = lista.filter((o) => {
    const limite = limiteDaPausa(o.pausa, r.pausasLimitesMin);
    return limite != null && (segundosDesde(o.desde, agora) ?? 0) > limite * 60;
  }).length;
  const espera = r.termometro?.esperaSeg ?? m?.esperaLivresSeg ?? null;
  const logadosNaUra = lista.filter((o) => o.local === 'ura');

  const mudar = (p: Partial<Filtro>) => setFiltro((f) => ({ ...f, ...p }));
  const temFiltro = filtro.busca || filtro.tom || filtro.local !== 'todos' || filtro.grupo;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">Painel ARGUS</h1>
            <StatusUra />
            {r.retencaoAtivo?.ativa && (
              <Selo tom="alerta">Todos no Ativo desde {horaCurta(r.retencaoAtivo.desde)}{r.retencaoAtivo.por ? ` · ${r.retencaoAtivo.por}` : ''}</Selo>
            )}
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Receptivo URA e grupos do Ativo, ao vivo · <b className="tabular-nums text-slate-700 dark:text-slate-200">{lista.length}</b> logado(s)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Clock className="size-3.5" aria-hidden />O tempo é o mesmo da tela da Argus (tempo no status)
          </span>
          <AlocarTodosNoAtivo r={r} />
        </div>
      </div>

      <section aria-label="Resumo" className="cartao p-0!">
        <div className="px-5 pt-4"><BarraDeEstados lista={lista} className="w-full" /></div>
        <div className="grid grid-cols-2 gap-1 p-2 lg:grid-cols-4">
          {TONS.map((t) => (
            <Contador key={t} tom={t} valor={contagem[t]} ativo={filtro.tom === t} apagado={filtro.tom != null && filtro.tom !== t}
              alerta={t === 'pausa' && estourando ? `${estourando} acima do limite` : undefined}
              aoClicar={() => mudar({ tom: filtro.tom === t ? null : t })} />
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-100 px-5 py-2.5 text-sm text-slate-500 dark:border-noite-800 dark:text-slate-400">
          <Numero valor={logadosNaUra.length} texto="na URA" dica={`Pessoas logadas na URA agora, ${logadosNaUra.filter((o) => o.fixo).length} fixa(s).`} />
          {espera != null && <Numero valor={`${espera} s`} texto="de espera por ligação"
            dica="Quanto, em média, quem está livre na URA espera por uma ligação (últimos 5 min). É o que move o status automático da URA." />}
          <Numero valor={m?.leadsDerivadosHoje ?? '–'} texto="leads hoje"
            dica={`${DEFINICOES.leads}${m?.filaClienteMediaSeg != null ? ` O cliente esperou ${m.filaClienteMediaSeg} s na fila, em média.` : ''}`} />
          <Numero valor={m?.transbordosHoje ?? '–'} texto="callbacks hoje" dica="Transbordos: o cliente pediu um humano, esperou na fila e desistiu ou estourou o tempo." />
        </p>
      </section>

      <Cartao className="p-0!">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between dark:border-noite-700">
          <label className="relative block w-full lg:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              value={filtro.busca}
              onChange={(e) => mudar({ busca: e.target.value })}
              placeholder="Buscar nome, ramal ou estado"
              aria-label="Buscar operador"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm outline-none focus:border-azul-500 focus:ring-2 focus:ring-azul-500/30 dark:border-noite-600 dark:bg-noite-900"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Segmentado rotulo="Onde" valor={filtro.local} aoMudar={(local) => mudar({ local, grupo: null })}
              opcoes={[{ valor: 'todos', texto: 'Todos' }, { valor: 'ura', texto: 'Receptivo URA' }, { valor: 'ativo', texto: 'Ativo' }]} />
            <Segmentado rotulo="Visão" valor={visao} aoMudar={setVisao}
              opcoes={[{ valor: 'juntos', texto: 'Todos juntos' }, { valor: 'grupo', texto: 'Por grupo' }]} />
            {visao === 'juntos' && ordem.coluna !== 'argus' && (
              <button type="button" onClick={() => setOrdem({ coluna: 'argus', inverso: false })}
                className="cursor-pointer rounded-lg px-2 py-1.5 text-xs font-semibold text-azul-700 hover:bg-azul-50 dark:text-azul-300 dark:hover:bg-noite-800">
                Ordem da Argus
              </button>
            )}
            {temFiltro && (
              <button type="button" onClick={() => setFiltro({ busca: '', tom: null, local: 'todos', grupo: null })}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-noite-800">
                <X className="size-3.5" aria-hidden />Limpar
              </button>
            )}
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto border-b border-slate-200 px-4 py-3 dark:border-noite-700" role="group" aria-label="Grupos">
          {grupos.filter((g) => filtro.local === 'todos' || g.local === filtro.local).map((g) => (
            <button
              key={g.grupo}
              type="button"
              aria-pressed={filtro.grupo === g.grupo}
              onClick={() => mudar({ grupo: filtro.grupo === g.grupo ? null : g.grupo })}
              className={clsx('inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                filtro.grupo === g.grupo
                  ? 'border-azul-600 bg-azul-600 text-white dark:border-azul-500 dark:bg-azul-500'
                  : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50 dark:border-noite-600 dark:bg-noite-900 dark:text-slate-300 dark:hover:bg-noite-800')}
            >
              {g.grupo}
              <span className={clsx('rounded-full px-1.5 tabular-nums', filtro.grupo === g.grupo ? 'bg-white/20' : 'bg-slate-100 dark:bg-noite-800')}>{g.total}</span>
            </button>
          ))}
        </div>

        <div className="pb-2">
          {!visiveis.length ? (
            <div className="p-4"><Vazio>{lista.length ? 'Ninguém com esse filtro.' : 'Ninguém logado na URA nem no Ativo agora.'}</Vazio></div>
          ) : visao === 'juntos' ? (
            <TabelaUnica itens={visiveis} agora={agora} naUra={naUra} ordem={ordem} aoOrdenar={(c) => setOrdem((o) => proximaOrdem(o, c))} />
          ) : (
            porGrupo.map((g) => (
              <section key={g.grupo} className="pt-2">
                <header className="flex items-center justify-between gap-3 bg-slate-50 px-4 py-2 dark:bg-noite-800/50">
                  <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide">
                    {g.local === 'ura' ? <Headset className="size-4 text-azul-600 dark:text-azul-400" aria-hidden /> : <UsersRound className="size-4 text-slate-400" aria-hidden />}
                    {g.grupo}
                    <span className="font-normal text-slate-500 tabular-nums dark:text-slate-400">({g.itens.length})</span>
                  </h2>
                  <BarraDeEstados lista={g.itens} />
                </header>
                <div className="pt-2"><Cabecalho /></div>
                <ul className="divide-y divide-slate-100 dark:divide-noite-800">
                  {g.itens.map((o) => <Linha key={o.ramal} o={o} agora={agora} naUra={naUra} />)}
                </ul>
              </section>
            ))
          )}
        </div>
      </Cartao>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Pausas r={r} agora={agora} />
        <Deslogados lista={r.operadoresDeslogados ?? []} />
      </div>
    </div>
  );
}
