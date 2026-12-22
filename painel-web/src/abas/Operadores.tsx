/**
 * [NOVO] Operadores online: a tela da Argus com o Receptivo URA e os grupos do Ativo (sem o Digital
 * nem as contas de teste). Estado com as cores da Argus, tempo no status correndo a cada segundo,
 * filtros por estado, local e grupo, busca e duas visões: todos juntos (a tabela da Argus, que
 * classifica pela coluna clicada) ou em blocos por grupo.
 */

import { clsx } from 'clsx';
import { ArrowDown, ArrowUp, ArrowUpDown, Clock, Coffee, Headset, PhoneCall, Search, UserCheck, UsersRound, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { useVisao } from '../dados';
import { cronometro } from '../formatos';
import {
  classificar, contarPorTom, filtrarOperadores, gruposDaLista, NOMES_DOS_TONS, ordenarPorGrupo, origemDaLigacao, pausaDeDescanso,
  proximaOrdem, tempoPorExtenso, tomDoEstado, type Coluna, type Filtro, type Ordem, type TomDoEstado,
} from '../operadores-online';
import type { OperadorOnline } from '../tipos';
import { Cartao, Esqueleto, Segmentado, Vazio } from '../ui/base';

function useAgora() {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return agora;
}

/** Cores de cada estado (as da Argus, em versão clara e escura). */
const COR: Record<TomDoEstado, { pilula: string; barra: string; ponto: string; cartao: string; Icone: ComponentType<{ className?: string }> }> = {
  livre: {
    pilula: 'bg-emerald-100 text-emerald-800 ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/30',
    barra: 'bg-emerald-500', ponto: 'bg-emerald-500', cartao: 'text-emerald-600 dark:text-emerald-400', Icone: UserCheck,
  },
  atendimento: {
    pilula: 'bg-rose-100 text-rose-800 ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/30',
    barra: 'bg-rose-500', ponto: 'bg-rose-500', cartao: 'text-rose-600 dark:text-rose-400', Icone: PhoneCall,
  },
  pausa: {
    pilula: 'bg-amber-100 text-amber-900 ring-amber-600/25 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/30',
    barra: 'bg-amber-400', ponto: 'bg-amber-400', cartao: 'text-amber-600 dark:text-amber-400', Icone: Coffee,
  },
  outro: {
    pilula: 'bg-lime-100 text-lime-900 ring-lime-700/25 dark:bg-lime-500/15 dark:text-lime-300 dark:ring-lime-400/30',
    barra: 'bg-lime-600', ponto: 'bg-lime-600', cartao: 'text-lime-700 dark:text-lime-400', Icone: Headset,
  },
};

const TONS: TomDoEstado[] = ['livre', 'atendimento', 'pausa', 'outro'];

const iniciais = (nome: string | null, ramal: string) =>
  (nome ? nome.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') : ramal.slice(-2));

const segundos = (iso: string | null, agora: number) => (iso ? Math.max(0, (agora - new Date(iso).getTime()) / 1000) : null);

function Estado({ o }: { o: OperadorOnline }) {
  const tom = tomDoEstado(o);
  return (
    <span className={clsx('inline-flex max-w-full items-center gap-1.5 truncate rounded-md px-2 py-1 text-xs font-semibold ring-1 ring-inset', COR[tom].pilula)}>
      <span className={clsx('relative flex size-2 shrink-0')}>
        {tom === 'atendimento' && <span className={clsx('absolute inline-flex size-full animate-ping rounded-full opacity-60', COR[tom].ponto)} />}
        <span className={clsx('relative inline-flex size-2 rounded-full', COR[tom].ponto)} />
      </span>
      <span className="truncate">{o.estado ?? NOMES_DOS_TONS[tom]}</span>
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
  const s = segundos(o.desde, agora);
  if (s == null) return <span className="text-slate-400">—</span>;
  const longo = s >= 600 && tomDoEstado(o) !== 'livre';
  return <span className={clsx('font-mono text-sm tabular-nums', longo ? 'font-bold text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200')}>{cronometro(s)}</span>;
}

function Contador({ tom, valor, ativo, aoClicar }: { tom: TomDoEstado; valor: number; ativo: boolean; aoClicar: () => void }) {
  const { Icone, cartao } = COR[tom];
  return (
    <button
      type="button"
      aria-pressed={ativo}
      onClick={aoClicar}
      className={clsx('cartao group cursor-pointer p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md',
        ativo && 'ring-2 ring-azul-500 dark:ring-azul-400')}
    >
      <div className="flex items-center justify-between">
        <span className="rotulo">{NOMES_DOS_TONS[tom]}</span>
        <Icone className={clsx('size-4', cartao)} aria-hidden />
      </div>
      <div className={clsx('mt-1 text-3xl font-bold tabular-nums', cartao)}>{valor}</div>
    </button>
  );
}

/** Barra com a proporção de cada estado no grupo. */
function BarraDoGrupo({ lista }: { lista: OperadorOnline[] }) {
  const c = contarPorTom(lista);
  const total = lista.length || 1;
  return (
    <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-noite-800" aria-hidden>
      {TONS.map((t) => c[t] ? <span key={t} className={COR[t].barra} style={{ width: `${(c[t] / total) * 100}%` }} /> : null)}
    </div>
  );
}

function Linha({ o, agora }: { o: OperadorOnline; agora: number }) {
  const tom = tomDoEstado(o);
  return (
    <li className="relative grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors hover:bg-slate-50 sm:grid-cols-[minmax(0,2.2fr)_minmax(0,1.6fr)_90px_100px] dark:hover:bg-noite-800/60">
      <span className={clsx('absolute inset-y-2 left-0 w-1 rounded-r', COR[tom].barra)} aria-hidden />
      <div className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
        <Avatar o={o} />
        <div className="min-w-0">
          <div className="truncate font-semibold">{o.nome ?? `Ramal ${o.ramal}`}</div>
          <div className="truncate text-xs text-slate-500 dark:text-slate-400">
            Ramal {o.ramal}
          </div>
        </div>
      </div>
      <div className="row-start-1 col-start-3 text-right sm:hidden"><Tempo o={o} agora={agora} /></div>
      <div className="col-span-3 flex min-w-0 items-center justify-between gap-2 sm:col-span-1 sm:block">
        <Estado o={o} />
        <span className="sm:hidden"><Origem o={o} /></span>
      </div>
      <div className="hidden sm:block"><Tempo o={o} agora={agora} /></div>
      <div className="hidden sm:block"><Origem o={o} /></div>
    </li>
  );
}

function Cabecalho() {
  return (
    <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.6fr)_90px_100px] gap-x-3 border-b border-slate-200 px-4 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 sm:grid dark:border-noite-700 dark:text-slate-400">
      <span>Operador</span><span>Estado</span><span>Tempo</span><span>Origem</span>
    </div>
  );
}

/** O estado preenchido, com as cores da tela da Argus. */
function corCheia(o: OperadorOnline) {
  const tom = tomDoEstado(o);
  if (tom === 'livre') return 'bg-emerald-600 text-white';
  if (tom === 'atendimento') return 'bg-rose-600 text-white';
  if (tom === 'outro') return 'bg-lime-700 text-white';
  return pausaDeDescanso(o.pausa) ? 'bg-yellow-300 text-yellow-950' : 'bg-amber-500 text-amber-950';
}

const COLUNAS: { id: Exclude<Coluna, 'argus'>; texto: string; classe: string }[] = [
  { id: 'grupo', texto: 'Grupo', classe: 'hidden md:table-cell' },
  { id: 'nome', texto: 'Nome do operador', classe: '' },
  { id: 'estado', texto: 'Estado', classe: 'w-28 sm:w-52' },
  { id: 'tempo', texto: 'Tempo', classe: 'w-24 sm:w-40' },
  { id: 'origem', texto: 'Origem', classe: 'hidden w-32 md:table-cell' },
];

/** Todos juntos, como na Argus. Clicar no cabeçalho classifica por ele. */
function TabelaUnica({ itens, agora, ordem, aoOrdenar }: { itens: OperadorOnline[]; agora: number; ordem: Ordem; aoOrdenar: (c: Coluna) => void }) {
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
                  className={clsx('flex w-full cursor-pointer items-center gap-1.5 px-3 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-noite-800',
                    ativa ? 'text-azul-700 dark:text-azul-300' : 'text-slate-600 dark:text-slate-300')}>
                  <span className="truncate">{c.id === 'nome' ? <>Nome<span className="hidden sm:inline"> do operador</span></> : c.texto}</span>
                  <Seta className={clsx('size-3.5 shrink-0', !ativa && 'opacity-40')} aria-hidden />
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {itens.map((o) => {
          const s = segundos(o.desde, agora);
          return (
            <tr key={o.ramal} className="odd:bg-slate-50 hover:bg-azul-50 dark:odd:bg-noite-800/40 dark:hover:bg-noite-800">
              <td className="hidden truncate px-3 py-2 text-slate-600 md:table-cell dark:text-slate-300">{o.grupo ?? '—'}</td>
              <td className="px-3 py-2">
                <div className="font-medium break-words sm:truncate" title={`Ramal ${o.ramal}`}>{o.nome ?? `Ramal ${o.ramal}`}</div>
                <div className="truncate text-xs text-slate-500 md:hidden dark:text-slate-400">{o.grupo}</div>
              </td>
              <td className={clsx('px-1.5 py-2 text-center text-xs font-semibold sm:text-sm', corCheia(o))}>
                <div className="break-words sm:truncate" title={o.estado ?? undefined}>{o.estado ?? NOMES_DOS_TONS[tomDoEstado(o)]}</div>
              </td>
              <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                {s == null ? '—' : <><span className="sm:hidden">{cronometro(s)}</span><span className="hidden sm:inline">{tempoPorExtenso(s)}</span></>}
              </td>
              <td className="hidden px-3 py-2 md:table-cell">{origemDaLigacao(o)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Operadores() {
  const { data: v } = useVisao();
  const agora = useAgora();
  const [filtro, setFiltro] = useState<Filtro>({ busca: '', tom: null, local: 'todos', grupo: null });
  const [visao, setVisao] = useState<'juntos' | 'grupo'>('juntos');
  const [ordem, setOrdem] = useState<Ordem>({ coluna: 'argus', inverso: false });
  const todos = v?.servicos.rodizio.dados?.operadoresOnline;
  const lista = useMemo(() => todos ?? [], [todos]);
  const contagem = useMemo(() => contarPorTom(filtrarOperadores(lista, { ...filtro, tom: null })), [lista, filtro]);
  const visiveis = useMemo(() => {
    const filtrados = filtrarOperadores(lista, filtro);
    return visao === 'juntos' ? classificar(filtrados, ordem) : ordenarPorGrupo(filtrados);
  }, [lista, filtro, visao, ordem]);
  const grupos = useMemo(() => gruposDaLista(lista), [lista]);
  const porGrupo = useMemo(() => gruposDaLista(visiveis).map((g) => ({ ...g, itens: visiveis.filter((o) => (o.grupo ?? '—') === g.grupo) })), [visiveis]);

  if (!v) return <Esqueleto className="h-96 w-full" />;
  if (!todos) return <Vazio>O rodízio ainda não mandou a lista de operadores (ele precisa estar rodando e atualizado).</Vazio>;

  const mudar = (p: Partial<Filtro>) => setFiltro((f) => ({ ...f, ...p }));
  const temFiltro = filtro.busca || filtro.tom || filtro.local !== 'todos' || filtro.grupo;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold"><UsersRound className="size-5 text-azul-600 dark:text-azul-400" aria-hidden />Operadores online</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Receptivo URA e grupos do Ativo, ao vivo · <b className="tabular-nums text-slate-700 dark:text-slate-200">{lista.length}</b> logado(s)
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <Clock className="size-3.5" aria-hidden />O tempo é o mesmo da tela da Argus (tempo no status)
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {TONS.map((t) => (
          <Contador key={t} tom={t} valor={contagem[t]} ativo={filtro.tom === t} aoClicar={() => mudar({ tom: filtro.tom === t ? null : t })} />
        ))}
      </div>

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
            <TabelaUnica itens={visiveis} agora={agora} ordem={ordem} aoOrdenar={(c) => setOrdem((o) => proximaOrdem(o, c))} />
          ) : (
            porGrupo.map((g) => (
              <section key={g.grupo} className="pt-2">
                <header className="flex items-center justify-between gap-3 bg-slate-50 px-4 py-2 dark:bg-noite-800/50">
                  <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide">
                    {g.local === 'ura' ? <Headset className="size-4 text-azul-600 dark:text-azul-400" aria-hidden /> : <UsersRound className="size-4 text-slate-400" aria-hidden />}
                    {g.grupo}
                    <span className="font-normal text-slate-500 tabular-nums dark:text-slate-400">({g.itens.length})</span>
                  </h2>
                  <BarraDoGrupo lista={g.itens} />
                </header>
                <div className="pt-2"><Cabecalho /></div>
                <ul className="divide-y divide-slate-100 dark:divide-noite-800">
                  {g.itens.map((o) => <Linha key={o.ramal} o={o} agora={agora} />)}
                </ul>
              </section>
            ))
          )}
        </div>
      </Cartao>
    </div>
  );
}
