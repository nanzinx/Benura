/**
 * [NOVO] Mapa de risco dos robôs (relatório de 7 e 30 dias): livres × robôs ligados → quanto custou
 * em callback de fila. A meta é 1 em 200 (0,5%). Com o botão "Teto do mapa" ligado, o automático respeita o teto.
 * [NOVO] Colunas de 20 em 20 robôs e o porquê dos callbacks de fila (o raio-x de cada um).
 * Limpo de propósito: no topo um número só, na grade só a cor e o %, e o detalhe aparece ao tocar.
 */

import { clsx } from 'clsx';
import { CircleHelp, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import {
  celulasDoMapa, FAIXAS_LIVRES, FAIXAS_ROBOS, foraDoMapa, MOTIVOS_DA_FILA, motivosDe, nivelDaCelula, pontosDoTeto, resumoDoMapa, taxaEmTexto, type NivelDaCelula, type PontoSeguro,
} from '../mapa-risco';
import type { CelulaDoMapa, MapaDeRisco as Mapa, MotivoDaFila, MotivosDoMapa, StatusDoMapa } from '../tipos';
import { Segmentado } from '../ui/base';

const COR: Record<NivelDaCelula, string> = {
  bom: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-100',
  atencao: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  ruim: 'bg-red-100 text-red-900 dark:bg-red-900/60 dark:text-red-100',
  pouca: 'bg-slate-100 text-slate-500 dark:bg-noite-800 dark:text-slate-400',
  vazia: 'border border-dashed border-slate-200 dark:border-noite-700',
};
const PONTO: Record<NivelDaCelula, string> = {
  bom: 'bg-emerald-500', atencao: 'bg-amber-500', ruim: 'bg-red-500', pouca: 'bg-slate-300 dark:bg-noite-600', vazia: '',
};
const FRASE: Record<NivelDaCelula, string> = {
  bom: 'dentro da meta', atencao: 'um pouco acima da meta', ruim: 'acima da meta', pouca: 'pouca amostra: ainda não dá para confiar', vazia: 'sem ligações',
};

const nomeDosLivres = (l: string) => (l === '4+' ? '4 ou mais livres' : `${l} livre${l === '1' ? '' : 's'}`);
const nomeDosRobos = (r: string) => (r === '0' ? 'nenhum robô' : r === '41+' ? '41 robôs ou mais' : `${r} robôs`);
const teto = (r: string) => (r === '41+' ? '41 ou mais robôs' : `até ${r.split('-')[1]} robôs`);
const faixaDoTeto = (r: string) => (r === '41+' ? '41 ou mais' : `${r.split('-')[0]} a ${r.split('-')[1]}`);
const virgula = (n: number) => String(n).replace('.', ',');

/** transbordos: os do período (o quadro Transbordos), para mostrar quantos o mapa não tem. */
export function MapaDeRisco({ mapa, transbordos, motivos }: { mapa: Mapa | undefined; transbordos?: number; motivos?: MotivosDoMapa }) {
  const [status, setStatus] = useState<StatusDoMapa | 'todos'>('todos');
  const [escolhida, setEscolhida] = useState<{ livres: string; robos: string } | null>(null);
  const [comoLer, setComoLer] = useState(false);
  const filtro = status === 'todos' ? null : status;
  const celulas = celulasDoMapa(mapa, filtro);
  const resumo = resumoDoMapa(mapa, filtro);
  const de = (livres: string, robos: string) => celulas.find((c) => c.livres === livres && c.robos === robos)!;
  const nivelGeral: NivelDaCelula = resumo.porDuzentos == null ? 'vazia' : resumo.porDuzentos <= 1 ? 'bom' : resumo.porDuzentos <= 2 ? 'atencao' : 'ruim';
  const atual = escolhida ? de(escolhida.livres, escolhida.robos) : null;
  // os transbordos do período são de todos os status: "fora do mapa" só faz sentido em Todos
  const fora = filtro == null && transbordos != null ? foraDoMapa(transbordos, resumo) : 0;

  return (
    <div className="grid gap-4">
      {/* o número do período e o filtro */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <span className={clsx('text-3xl font-bold tabular-nums', {
            'text-emerald-600 dark:text-emerald-400': nivelGeral === 'bom',
            'text-amber-600 dark:text-amber-400': nivelGeral === 'atencao',
            'text-red-600 dark:text-red-400': nivelGeral === 'ruim',
            'text-slate-400': nivelGeral === 'vazia',
          })}>{resumo.porDuzentos == null ? '–' : virgula(resumo.porDuzentos)}</span>
          <span className="text-sm leading-tight text-slate-600 dark:text-slate-300">
            callback(s) de fila a cada 200 leads<br />
            <span className="text-xs text-slate-500 dark:text-slate-400">meta: 1 · {resumo.leads} leads no período</span>
          </span>
        </div>
        <Segmentado rotulo="Status da URA no mapa" valor={status} aoMudar={(v) => { setStatus(v); setEscolhida(null); }}
          opcoes={[{ valor: 'todos', texto: 'Todos' }, { valor: 'calma', texto: 'Calma' }, { valor: 'normal', texto: 'Normal' }, { valor: 'agressiva', texto: 'Agressiva' }]} />
      </div>

      {/* todos os callbacks do período, separados: só os de fila entram no % */}
      <ul aria-label="Callbacks do período" className="-mt-1 flex flex-wrap gap-1.5 text-xs">
        <Contagem cor="bg-slate-100 text-slate-700 dark:bg-noite-800 dark:text-slate-200" ponto="bg-red-500" n={resumo.fila}
          texto="de fila (entram no %)" dica="Não havia ninguém livre quando o cliente entrou: faltou gente. É o que os robôs podem causar." mostrarZero />
        <Contagem cor="bg-violet-50 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200" ponto="bg-violet-500" n={resumo.invisiveis}
          texto="invisível(is), havia gente livre" dica="Tinha gente livre durante toda a espera e a ligação não chegou (telefonia ou Argus). Não depende dos robôs, por isso fica fora do %. O pontinho roxo no quadrinho mostra onde caíram." />
        <Contagem cor="bg-slate-100 text-slate-500 dark:bg-noite-800 dark:text-slate-400" ponto="bg-slate-400" n={fora}
          texto="fora do mapa" dica="Callbacks do período que o mapa não tem: de antes de ele começar a anotar ou logo depois de um reinício (sem a foto da URA daquela hora). Estão no quadro Transbordos." />
      </ul>
      {/* [NOVO] por que os de fila (o raio-x de cada um) */}
      <PorQue soma={motivosDe(motivos, filtro)} fila={resumo.fila} titulo="Por que os de fila" />

      {/* a grade: só a cor e o %; o detalhe aparece ao tocar */}
      <div role="grid" aria-label="Mapa de risco: livres × robôs ligados" className="grid grid-cols-[3.25rem_repeat(4,minmax(0,1fr))] gap-1 sm:grid-cols-[6.5rem_repeat(4,minmax(0,1fr))] sm:gap-1.5">
        <span className="self-end text-[10px] font-semibold uppercase tracking-wide text-slate-400 sm:text-xs">livres</span>
        {FAIXAS_ROBOS.map((r) => (
          <span key={r} className="self-end text-center text-[10px] font-semibold text-slate-500 sm:text-xs dark:text-slate-400">
            {r}
          </span>
        ))}
        {FAIXAS_LIVRES.map((l, li) => (
          <Linha key={`${l}-${status}`} livres={l} indice={li} de={de} escolhida={escolhida}
            aoEscolher={(robos) => setEscolhida(escolhida?.livres === l && escolhida.robos === robos ? null : { livres: l, robos })} />
        ))}
        <span />
        <span className="col-span-4 text-center text-[10px] text-slate-400 sm:text-xs">robôs ligados →</span>
      </div>

      {/* embaixo: o detalhe do quadrinho tocado ou, sem nenhum, o ponto seguro */}
      <div className="min-h-24 rounded-xl bg-slate-50 p-3 dark:bg-noite-800/60">
        {atual ? <Detalhe c={atual} motivos={motivosDe(motivos, filtro, atual.livres, atual.robos)} aoFechar={() => setEscolhida(null)} /> : <PontosSeguros pontos={pontosDoTeto(mapa, motivos, filtro)} />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {(['bom', 'atencao', 'ruim', 'pouca'] as const).map((n) => (
            <span key={n} className="inline-flex items-center gap-1"><span className={clsx('size-2.5 rounded-full', PONTO[n])} aria-hidden />
              {n === 'bom' ? 'até 0,5%' : n === 'atencao' ? 'até 1%' : n === 'ruim' ? 'acima de 1%' : 'pouca amostra'}
            </span>
          ))}
        </span>
        <button type="button" onClick={() => setComoLer(!comoLer)} aria-expanded={comoLer}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-azul-700 hover:bg-azul-50 dark:text-azul-300 dark:hover:bg-noite-800">
          <CircleHelp className="size-3.5" aria-hidden /> Como ler
        </button>
      </div>
      {comoLer && (
        <div className="animate-entrar grid gap-1.5 text-sm text-slate-600 dark:text-slate-300">
          <p>Cada quadrinho é um momento da URA: quanta gente estava livre (linha) e quantos robôs estavam ligados (coluna) quando o cliente entrou. O % é quantas dessas ligações viraram callback de fila. A meta é 1 a cada 200 (0,5%).</p>
          <p>O <b>teto sugerido</b> (embaixo da grade e na aba URA e robôs) mostra o máximo que ficou no verde. Com o botão <b>Teto do mapa</b> ligado (aba URA e robôs), o automático não passa dele; desligado, é só sugestão.</p>
          <p><b>Por que os de fila</b>: o raio-x de cada callback diz o que faltou. <b>Derivações juntas</b>: o livre atendeu outra ligação (faltou gente, não robô). <b>URA sem livre</b>: o livre saiu, pausou ou caiu. <b>Carência</b>: só havia livre com a telefonia recém-trocada.</p>
          <p>Callback <b>de fila</b>: não havia ninguém livre quando o cliente entrou. Só esses entram no %. <b>Invisível</b>: tinha gente livre e a ligação não chegou (telefonia ou Argus). <b>Fora do mapa</b>: de antes de o mapa começar a anotar ou logo depois de um reinício.</p>
        </div>
      )}
    </div>
  );
}

function Linha({ livres, indice, de, escolhida, aoEscolher }: {
  livres: string; indice: number; de: (l: string, r: string) => CelulaDoMapa;
  escolhida: { livres: string; robos: string } | null; aoEscolher: (robos: string) => void;
}) {
  return (
    <>
      <span className="self-center text-xs font-semibold text-slate-700 sm:text-sm dark:text-slate-200">
        {livres}<span className="max-sm:hidden"> livre{livres === '1' ? '' : 's'}</span>
      </span>
      {FAIXAS_ROBOS.map((r, ri) => {
        const c = de(livres, r);
        const nivel = nivelDaCelula(c);
        const marcada = escolhida?.livres === livres && escolhida.robos === r;
        const apagada = escolhida && !marcada;
        if (nivel === 'vazia') return <span key={r} aria-hidden className={clsx('h-10 rounded-lg sm:h-12', COR.vazia)} />;
        return (
          <button key={r} type="button" onClick={() => aoEscolher(r)} aria-pressed={marcada}
            aria-label={`${nomeDosLivres(livres)}, ${nomeDosRobos(r)}: ${taxaEmTexto(c)}, ${FRASE[nivel]}${c.invisiveis ? `, ${c.invisiveis} invisível(is)` : ''}`}
            style={{ animationDelay: `${(indice * FAIXAS_ROBOS.length + ri) * 18}ms` }}
            className={clsx('animate-entrar [animation-duration:0.3s] [animation-fill-mode:backwards] relative h-10 cursor-pointer rounded-lg text-[11px] font-bold tabular-nums transition duration-150 sm:h-12 sm:text-sm',
              'hover:scale-[1.06] hover:shadow-md focus-visible:outline-2 focus-visible:outline-azul-500',
              COR[nivel], marcada && 'scale-[1.06] shadow-md ring-2 ring-azul-500 dark:ring-azul-300', apagada && 'opacity-45')}>
            {taxaEmTexto(c)}
            {c.invisiveis > 0 && (
              <span aria-hidden className="absolute -top-1.5 -right-1.5 grid min-w-4 place-items-center rounded-full bg-violet-500 px-1 text-[9px] leading-4 font-bold text-white shadow-sm ring-2 ring-white sm:text-[10px] dark:ring-noite-900">
                {c.invisiveis}
              </span>
            )}
          </button>
        );
      })}
    </>
  );
}

function Detalhe({ c, motivos, aoFechar }: { c: CelulaDoMapa; motivos: Record<MotivoDaFila, number>; aoFechar: () => void }) {
  const nivel = nivelDaCelula(c);
  const total = c.leads + c.fila;
  const porDuzentos = total ? Math.round((c.fila / total) * 200 * 10) / 10 : 0;
  return (
    <div key={`${c.livres}|${c.robos}`} className="animate-entrar grid gap-2">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          {nomeDosLivres(c.livres)} com {nomeDosRobos(c.robos)}
        </p>
        <button type="button" onClick={aoFechar} aria-label="Fechar o detalhe" className="-m-1 cursor-pointer rounded-md p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-noite-700">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
        <span className={clsx('rounded-md px-2 py-0.5 font-bold tabular-nums', COR[nivel])}>{taxaEmTexto(c)}</span>
        <span>{total ? FRASE[nivel] : 'nenhum lead nem callback de fila aqui'}{nivel !== 'pouca' && <> · mais ou menos <b>{virgula(porDuzentos)}</b> a cada 200</>}</span>
      </p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <span>{c.leads} lead(s) · {c.fila} callback(s) de fila</span>
        {c.invisiveis > 0 && (
          <span className="rounded-md bg-violet-50 px-1.5 py-0.5 font-medium text-violet-800 dark:bg-violet-950/60 dark:text-violet-200">
            {c.invisiveis} invisível(is): havia gente livre e a ligação não chegou (fora do %)
          </span>
        )}
      </p>
      <PorQue soma={motivos} fila={c.fila} titulo="Por quê" />
    </div>
  );
}

/** [NOVO] "Por que os de fila: 3 derivações juntas · 1 URA sem livre · 2 sem raio-x". */
function PorQue({ soma, fila, titulo }: { soma: Record<MotivoDaFila, number>; fila: number; titulo: string }) {
  if (!fila) return null;
  const explicados = MOTIVOS_DA_FILA.reduce((t, m) => t + soma[m.id], 0);
  const sem = Math.max(0, fila - explicados);
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
      <span className="font-semibold">{titulo}:</span>
      {MOTIVOS_DA_FILA.filter((m) => soma[m.id]).map((m) => (
        <span key={m.id} title={m.dica} className="rounded-md bg-slate-100 px-1.5 py-0.5 dark:bg-noite-800"><b className="tabular-nums">{soma[m.id]}</b> {m.nome}</span>
      ))}
      {sem > 0 && <span className="text-slate-400" title="Sem o raio-x do callback (anteriores a esta versão, ou o relatório da Argus não trouxe a hora)"><b className="tabular-nums">{sem}</b> sem raio-x</span>}
    </p>
  );
}

function PontosSeguros({ pontos }: { pontos: PontoSeguro[] }) {
  const algum = pontos.some((p) => p.ate || p.parou);
  return (
    <div className="grid gap-2">
      <p className="flex flex-wrap items-center gap-x-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
        <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> Teto sugerido: até onde ficou na meta
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">só sugestão</span>
        <span className="font-normal text-slate-500 max-sm:w-full max-sm:text-xs dark:text-slate-400"><span className="max-sm:hidden">· </span>toque num quadrinho para ver o detalhe</span>
      </p>
      {algum ? (
        <ul className="flex flex-wrap gap-1.5 text-xs">
          {pontos.map((p) => (
            <li key={p.livres} className={clsx('rounded-full px-2.5 py-1', p.ate ? COR.bom : p.parou ? COR.ruim : COR.pouca)}>
              <b>{nomeDosLivres(p.livres)}:</b>{' '}
              {p.ate ? teto(p.ate) : p.parou ? `nem ${faixaDoTeto(p.parou)} robôs` : 'sem dados ainda'}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">Ainda sem ligações suficientes (50 por faixa de 10 robôs) para dizer. O mapa vai enchendo com os dias.</p>
      )}
      <p className="text-[11px] text-slate-500 dark:text-slate-400">De 10 em 10 robôs, sem contar os de fila por "URA sem livre" e "carência" (menos robôs não evitariam).</p>
    </div>
  );
}

function Contagem({ n, texto, dica, cor, ponto, mostrarZero = false }: { n: number; texto: string; dica: string; cor: string; ponto: string; mostrarZero?: boolean }) {
  if (!n && !mostrarZero) return null;
  return (
    <li title={dica} className={clsx('inline-flex animate-entrar items-center gap-1.5 rounded-full px-2.5 py-1', cor)}>
      <span className={clsx('size-2 rounded-full', ponto)} aria-hidden />
      <b className="tabular-nums">{n}</b> {texto}
    </li>
  );
}
