/**
 * Aba "URA e robôs": no topo, o rodízio dos robôs ([NOVO] automático, só pânico ou
 * desligados); embaixo, os interruptores (pânico, URA cheia, cliente de risco) em linhas
 * compactas, com a explicação longa em "Como funciona", e os clientes de risco recolhidos.
 */

import { clsx } from 'clsx';
import { ArrowRightLeft, Bell, BellRing, Bot, Calculator, PowerOff, Search, ShieldAlert } from 'lucide-react';
import { useState, type ComponentType, type ReactNode } from 'react';
import type { ComandoUra } from '../api';
import { useComandoUra, useGrupoRobos, useModoRobos, useRelatorioPeriodo, useRisco, useTransferirGrupoRobos, useVisao } from '../dados';
import { pontosDoTeto, tetoSugerido } from '../mapa-risco';
import { dataBr, horaCurta, motivoLegivel } from '../formatos';
import { descreverCalculo } from '../calculo-robos';
import { StatusUra } from '../componentes/StatusUra';
import { ativarAvisos, avisosAtivos } from '../notificacoes';
import type { ModoRobos, SaudeRodizio } from '../tipos';
import { Botao, Cartao, ComoFunciona, Esqueleto, Recolhivel, Selo, Vazio, VerMais, type Tom } from '../ui/base';
import { Campo, CAMPO, Dialogo } from '../ui/dialogo';
import { useRetorno } from '../ui/retorno';
import { semAcesso, usePode } from '../sessao';

interface Confirmar { titulo: string; texto: ReactNode; perigo?: boolean }

interface PropsInterruptor {
  comando: ComandoUra;
  titulo: string;
  estado: { texto: string; tom: Tom; pulsar?: boolean };
  /** uma linha: o que ele faz */
  resumo: ReactNode;
  /** a explicação longa (em "Como funciona") */
  children?: ReactNode;
  ligar: { texto: string; perigo?: boolean; confirmar?: Confirmar };
  desligar: { texto: string; confirmar?: Confirmar };
  rodape?: ReactNode;
}

/** Um interruptor em cartão compacto: estado, uma linha, os dois botões e o "Como funciona". */
function Interruptor({ comando, titulo, estado, resumo, children, ligar, desligar, rodape }: PropsInterruptor) {
  const mutacao = useComandoUra(comando);
  const { confirmar } = useRetorno();
  const bloqueio = usePode('supervisor') ? null : semAcesso('supervisor');
  const executar = async (ligado: boolean) => {
    const c = ligado ? ligar.confirmar : desligar.confirmar;
    if (c && !(await confirmar({ ...c, confirmar: ligado ? ligar.texto : desligar.texto }))) return;
    mutacao.mutate(ligado);
  };
  const alvo = mutacao.isPending ? mutacao.variables : null;
  return (
    <Cartao titulo={titulo} extra={<Selo tom={estado.tom} pulsar={estado.pulsar}>{estado.texto}</Selo>}>
      <div className="grid content-start gap-3 text-sm leading-relaxed">
        <p className="text-slate-600 dark:text-slate-300">{resumo}</p>
        {children && <ComoFunciona>{children}</ComoFunciona>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Botao variante={ligar.perigo ? 'perigo' : 'primario'} carregando={alvo === true} disabled={mutacao.isPending} semAcesso={bloqueio} onClick={() => executar(true)}>{ligar.texto}</Botao>
        <Botao variante="secundario" carregando={alvo === false} disabled={mutacao.isPending} semAcesso={bloqueio} onClick={() => executar(false)}>{desligar.texto}</Botao>
      </div>
      {rodape}
    </Cartao>
  );
}

const MODOS: { id: ModoRobos; titulo: string; linha: string; Icone: ComponentType<{ className?: string }>; cor: string }[] = [
  {
    id: 'automatico', titulo: 'Automático', Icone: Bot, cor: 'border-azul-500 bg-azul-50 text-azul-800 dark:border-azul-400 dark:bg-noite-800 dark:text-azul-100',
    linha: 'O BenURA liga e desliga sozinho, na ordem, conforme os livres e o status da URA.',
  },
  {
    id: 'panico', titulo: 'Só pânico', Icone: ShieldAlert, cor: 'border-amarelo-500 bg-amarelo-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-100',
    linha: 'A supervisão liga pela Argus; o BenURA só desliga quando falta gente livre.',
  },
  {
    id: 'desligados', titulo: 'Desligados', Icone: PowerOff, cor: 'border-red-500 bg-red-50 text-red-800 dark:border-red-700 dark:bg-red-950/60 dark:text-red-200',
    linha: 'Todos os robôs desligados e mantidos assim. O resto da automação segue.',
  },
];

/** [NOVO] "Rodízio dos robôs": escolhe o modo; desligar e voltar ao automático pedem confirmação. */
function RodizioRobos({ r }: { r: SaudeRodizio }) {
  const mutacao = useModoRobos();
  const mutacaoGrupo = useGrupoRobos();
  const [modalTransferir, setModalTransferir] = useState(false);
  const { confirmar } = useRetorno();
  const pode = usePode('supervisor');
  const robos = r.robos;
  const modo: ModoRobos = robos?.modo ?? 'panico';
  const atual = MODOS.find((m) => m.id === modo)!;
  const calculo = descreverCalculo(robos?.calculo);
  const gruposTexto = r.gruposRobos?.length
    ? r.gruposRobos.map((g) => `${g.nome} (${g.robos})`).join(', ')
    : null;
  const gruposDisponiveis = r.gruposRobosDisponiveis?.length ? r.gruposRobosDisponiveis : (r.gruposRobos || []);
  const grupoEscolhido = r.grupoRobos?.grupoId ?? null;

  const escolher = async (novo: ModoRobos) => {
    if (novo === modo || mutacao.isPending) return;
    if (novo === 'desligados' && !(await confirmar({
      titulo: 'Desligar todos os robôs?',
      texto: <p>Os robôs parados desligam <b>agora</b>; os que estão em ligação terminam a chamada e desligam em seguida (nenhum cliente é cortado). Eles ficam desligados até alguém escolher outro modo. O rodízio dos humanos, o roteador e as rotinas seguem normais.</p>,
      confirmar: 'Desligar robôs', perigo: true,
    }))) return;
    if (novo === 'automatico' && modo === 'desligados' && !(await confirmar({
      titulo: 'Voltar os robôs ao automático?',
      texto: <p>O BenURA volta a ligar robôs na ordem (OPER VIRTUAL 1, 2… e os DTMF no fim), conforme os humanos livres na URA e o status da URA.</p>,
      confirmar: 'Voltar ao automático',
    }))) return;
    mutacao.mutate(novo);
  };

  return (
    <section className="cartao mb-5">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Rodízio dos robôs</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {atual.linha}{robos?.modoDesde ? ` · desde ${horaCurta(robos.modoDesde)}${robos.modoPor ? ` (${robos.modoPor})` : ''}` : ''}
          </p>
          {gruposTexto && (
            <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
              nos grupos: {gruposTexto}
            </p>
          )}
        </div>
        <div className="flex gap-6 text-right">
          <div><span className="rotulo block">Ligados agora</span><b className="text-2xl tabular-nums">{robos?.ligados ?? '–'}</b><span className="text-sm text-slate-500"> / {robos?.total ?? '–'}</span></div>
          {modo === 'automatico' && <TetoSugerido livres={r.termometro?.livresAgora} ligados={robos?.ligados} aplicado={Boolean(r.tetoDoMapa?.ligado)} />}
          {modo === 'automatico' && (
            <div title="Robôs por humano livre: pela taxa real de derivação e a meta do status da URA">
              <span className="rotulo block">Por livre</span>
              <b className="text-2xl tabular-nums">{robos?.porLivreComStatus ?? robos?.porLivre ?? '–'}</b>
            </div>
          )}
        </div>
      </header>
      {gruposDisponiveis.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-noite-700 dark:bg-noite-800/40">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Grupo ativo:
            </span>
            <select
              aria-label="Grupo de robôs ativo"
              value={grupoEscolhido ?? 'todos'}
              disabled={mutacaoGrupo.isPending || !pode}
              onChange={(e) => mutacaoGrupo.mutate(e.target.value === 'todos' ? null : Number(e.target.value))}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm font-medium text-slate-800 shadow-sm transition hover:border-slate-400 dark:border-noite-600 dark:bg-noite-900 dark:text-slate-100 dark:hover:border-noite-500"
            >
              <option value="todos">Todos (automático)</option>
              {gruposDisponiveis.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nome} ({g.robos} {g.robos === 1 ? 'robô' : 'robôs'})
                </option>
              ))}
            </select>
            {r.grupoRobos?.escolhido && (
              <span className="rounded-full bg-azul-50 px-2 py-0.5 text-[11px] font-semibold text-azul-700 dark:bg-noite-700 dark:text-azul-300">
                filtro manual ativo
              </span>
            )}
          </div>
          <Botao
            variante="secundario"
            icone={<ArrowRightLeft className="size-3.5" />}
            className="!min-h-8 px-3 py-1 text-xs"
            onClick={() => setModalTransferir(true)}
            disabled={!pode}
            semAcesso={pode ? null : semAcesso('supervisor')}
            title="Transferir robôs entre grupos URA PORT na Argus"
          >
            Mover robôs
          </Botao>
        </div>
      )}
      {modalTransferir && (
        <ModalTransferirRobos
          grupos={gruposDisponiveis}
          grupoAtivoId={grupoEscolhido}
          fechar={() => setModalTransferir(false)}
        />
      )}
      {modo === 'automatico' && calculo && (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600 dark:bg-noite-800/60 dark:text-slate-300">
          <Calculator className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden />
          <span>{calculo}</span>
        </p>
      )}
      <div role="radiogroup" aria-label="Modo dos robôs" className="grid gap-3 sm:grid-cols-3">
        {MODOS.map((m) => {
          const ativo = m.id === modo;
          return (
            <button key={m.id} type="button" role="radio" aria-checked={ativo} disabled={mutacao.isPending || !pode} onClick={() => escolher(m.id)}
              title={pode ? undefined : semAcesso('supervisor')}
              className={clsx('flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3.5 text-left transition-all motion-reduce:transition-none disabled:cursor-progress',
                !pode && 'disabled:cursor-not-allowed', !pode && !ativo && 'opacity-60',
                ativo ? clsx(m.cor, 'shadow-sm') : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50 dark:border-noite-700 dark:hover:border-noite-600 dark:hover:bg-noite-800/50')}>
              <m.Icone className={clsx('mt-0.5 size-5 shrink-0', !ativo && 'text-slate-400')} />
              <span>
                <span className="flex items-center gap-2 font-semibold">{m.titulo}{ativo && <span className="rounded-full bg-current/10 px-2 py-0.5 text-[11px] font-bold uppercase">agora</span>}</span>
                <span className={clsx('mt-0.5 block text-xs', ativo ? 'opacity-85' : 'text-slate-500 dark:text-slate-400')}>{m.linha}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-3">
        <ComoFunciona>
          <p><b>Automático:</b> liga em ordem crescente (OPER VIRTUAL 0/1, 2, 3… e os DTMF no fim) e reduz do último para o primeiro, pulando quem está em ligação. Ficam ligados os robôs por livre × humanos livres na URA. Ninguém livre: desliga todos na hora.</p>
          <p><b>Robôs por livre:</b> sai da taxa real dos últimos 30 min (derivações ÷ minutos de robô ligado) e da espera alvo do status da URA: calma 45 s, normal 90 s, agressiva 120 s. Cada status tem um piso e um teto (calma 20, normal 4 a 10, agressiva 2 a 6); com 1 livre vale o teto. Na calma com 2 livres ou mais, liga todos os robôs. No começo do dia, enquanto mede a taxa, vale o ajuste do dia. Escolher à mão vale até virar o dia.</p>
          <p><b>Só pânico:</b> como antes — quem liga é a supervisão, pela Argus; o BenURA só desliga nas regras do pânico (cartão abaixo).</p>
          <p><b>Desligados:</b> para quando os callbacks não param. Os parados desligam na hora, os em ligação ao terminar; se alguém ligar um robô pela Argus, o BenURA desliga de novo. O rodízio dos humanos, o roteador e as rotinas continuam.</p>
          <p><b>Grupos e transferência:</b> o BenURA identifica todos os grupos URA PORT da Argus. Você pode selecionar um grupo específico no menu "Grupo ativo" para focar o controle e o vigia de callbacks apenas nele, ou usar "Mover robôs" para transferir os ramais virtuais de uma URA PORT para outra na Argus com efeito imediato.</p>
        </ComoFunciona>
      </div>
    </section>
  );
}

/** [NOVO] Diálogo para transferir robôs entre grupos URA PORT da Argus. */
function ModalTransferirRobos({
  grupos,
  grupoAtivoId,
  fechar,
}: {
  grupos: Array<{ id: number; nome: string; robos: number }>;
  grupoAtivoId: number | null;
  fechar: () => void;
}) {
  const mutacao = useTransferirGrupoRobos();
  const [origemId, setOrigemId] = useState<number>(() => {
    if (grupoAtivoId != null && grupos.some((g) => g.id === grupoAtivoId)) return grupoAtivoId;
    const comRobos = grupos.filter((g) => g.robos > 0);
    return comRobos[0]?.id ?? grupos[0]?.id ?? 0;
  });
  const [destinoId, setDestinoId] = useState<number>(() => {
    const idBase = grupoAtivoId ?? (grupos[0]?.id ?? 0);
    const outro = grupos.find((g) => g.id !== idBase);
    return outro?.id ?? 0;
  });

  const grupoOrigem = grupos.find((g) => g.id === origemId);
  const grupoDestino = grupos.find((g) => g.id === destinoId);
  const qtd = grupoOrigem?.robos ?? 0;

  const confirmar = async () => {
    if (!origemId || !destinoId || origemId === destinoId) return;
    await mutacao.mutateAsync({ grupoOrigemId: origemId, grupoDestinoId: destinoId });
    fechar();
  };

  return (
    <Dialogo
      titulo="Mover robôs entre grupos URA PORT"
      icone={<ArrowRightLeft className="size-5" />}
      fechar={fechar}
      aoEnviar={confirmar}
      largura={460}
      rodape={
        <>
          <Botao variante="secundario" onClick={fechar} disabled={mutacao.isPending}>
            Cancelar
          </Botao>
          <Botao
            variante="primario"
            onClick={confirmar}
            carregando={mutacao.isPending}
            disabled={!origemId || !destinoId || origemId === destinoId || qtd === 0}
          >
            Mover {qtd > 0 ? `${qtd} robô(s)` : 'robôs'}
          </Botao>
        </>
      }
    >
      <div className="space-y-4">
        <p>
          Transfira os operadores virtuais DTMF de uma URA PORT para outra na Argus. A mudança tem efeito imediato.
        </p>
        <Campo rotulo="Grupo de origem (de onde saem)">
          <select
            value={origemId}
            onChange={(e) => {
              const novo = Number(e.target.value);
              setOrigemId(novo);
              if (destinoId === novo) {
                const outro = grupos.find((g) => g.id !== novo);
                if (outro) setDestinoId(outro.id);
              }
            }}
            className={CAMPO}
          >
            {grupos.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nome} ({g.robos} {g.robos === 1 ? 'robô' : 'robôs'})
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Grupo de destino (para onde vão)">
          <select
            value={destinoId}
            onChange={(e) => setDestinoId(Number(e.target.value))}
            className={CAMPO}
          >
            {grupos
              .filter((g) => g.id !== origemId)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nome} ({g.robos} {g.robos === 1 ? 'robô' : 'robôs'})
                </option>
              ))}
          </select>
        </Campo>
        {qtd === 0 && (
          <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
            O grupo de origem selecionado não possui nenhum robô para transferir.
          </p>
        )}
        {qtd > 0 && grupoDestino && (
          <p className="rounded-lg bg-azul-50 p-2.5 text-xs text-azul-700 dark:bg-noite-800 dark:text-azul-300">
            {qtd} robô(s) do grupo <b>{grupoOrigem?.nome}</b> serão transferidos para o grupo <b>{grupoDestino.nome}</b>.
          </p>
        )}
      </div>
    </Dialogo>
  );
}

function ClientesDeRisco() {
  const { data, isLoading } = useRisco();
  const [busca, setBusca] = useState('');
  const todos = data?.clientes ?? [];
  const lista = todos.filter((c) => !busca || c.mascara.replace(/\D/g, '').includes(busca.replace(/\D/g, '')));
  const pior = todos[0];
  return (
    <Recolhivel chave="clientes-risco" titulo="Os 20 clientes de maior risco"
      resumo={<p className="text-sm text-slate-500 dark:text-slate-400">{pior ? `${todos.length} cliente(s) · o de mais risco: ${pior.mascara} (${pior.callbacks} callback(s))` : 'Nenhum cliente de risco ainda.'}</p>}
      extra={(
        <label className="relative">
          <span className="sr-only">Buscar por DDD ou final</span>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="DDD ou final" inputMode="numeric"
            className="w-36 rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-sm dark:border-noite-600 dark:bg-noite-950" />
        </label>
      )}>
      {isLoading ? <Esqueleto className="h-24 w-full" /> : lista.length ? (
        <VerMais itens={lista} limite={8} chave="clientes-risco" render={(itens) => (
          <div className="overflow-x-auto">
            <table className="tabela">
              <thead><tr><th>Telefone</th><th className="text-right">Callbacks</th><th className="text-right">Atendeu</th><th>Último dia</th><th className="hidden sm:table-cell">Motivo</th></tr></thead>
              <tbody>{itens.map((c) => (
                <tr key={c.mascara + c.ultimoDia}>
                  <td className="numero">{c.mascara}</td>
                  <td className="numero text-right font-semibold">{c.callbacks}</td>
                  <td className="numero text-right">{c.atendeu}</td>
                  <td className="numero">{dataBr(c.ultimoDia)}</td>
                  <td className="hidden sm:table-cell">{c.motivos.join(', ')}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )} />
      ) : <Vazio>{busca ? 'Nenhum cliente com esse número.' : 'Nenhum cliente de risco ainda.'}</Vazio>}
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Só o telefone mascarado: o BenURA não guarda o número.</p>
    </Recolhivel>
  );
}

function BotaoAvisos() {
  const [estado, setEstado] = useState(avisosAtivos() ? 'Som ligado' : '');
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-noite-800">
      <Botao variante="fantasma" icone={estado ? <BellRing className="size-4" /> : <Bell className="size-4" />} onClick={async () => {
        const r = await ativarAvisos();
        setEstado(`Som ligado · notificações ${r.notificacoes === 'granted' ? 'ligadas' : r.notificacoes === 'sem suporte' ? 'sem suporte neste navegador' : 'bloqueadas no navegador'}`);
      }}>Ativar som e notificações</Botao>
      <span className="text-sm text-slate-500 dark:text-slate-400">{estado}</span>
    </div>
  );
}

const SUBTITULO: Record<ModoRobos, string> = {
  automatico: 'O BenURA liga e desliga os robôs sozinho.',
  panico: 'Quem liga os robôs é a supervisão, pela Argus. O BenURA só desliga.',
  desligados: 'Robôs desligados pelo painel. O resto da automação segue.',
};

export function Ura() {
  const { data: v } = useVisao();
  const r = v?.servicos.rodizio.dados;
  if (!v) return <Esqueleto className="h-96 w-full" />;
  if (!r) {
    return (
      <Cartao titulo="URA e robôs">
        <Vazio>{v.automacao?.estado === 'desligada'
          ? 'A automação está desligada: os controles da URA voltam quando ela for religada (botão no topo da página).'
          : 'O rodízio não está respondendo. Veja a aba Serviços.'}</Vazio>
      </Cartao>
    );
  }
  const modo: ModoRobos = r.robos?.modo ?? 'panico';
  const p = r.panico;
  const cheia = r.uraCheia;
  const risco = v?.alertas;
  const antesDeSair = Math.round((p?.antesDeSairMs ?? 60_000) / 1000);
  const passoFixo = Math.round((p?.fixoReduzirMs ?? 60_000) / 1000);
  const fixoOcioso = Math.round((p?.fixoOciosoMs ?? 180_000) / 60_000);

  return (
    <>
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">URA e robôs</h1>
          <StatusUra />
          {r.uraCheiaLivres?.ativa && (
            <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
              title="URA calma com URA cheia: faltando livre, sobem os mais antigos livres do Ativo; passando do máximo, voltam os livres há mais tempo. Quem volta só sobe de novo depois de atender no Ativo.">
              Calma + URA cheia: mantendo de {r.uraCheiaLivres.min} a {r.uraCheiaLivres.max} livres (agora {r.uraCheiaLivres.contados})
            </span>
          )}
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400">{SUBTITULO[modo]}</p>
      </div>
      <RodizioRobos r={r} />
      <div className="mb-5 grid items-start gap-5 lg:grid-cols-3">
        {modo === 'panico' && p ? (
          <Interruptor comando="panico" titulo="Pânico dos robôs"
            estado={p.ativoAgora ? { texto: p.tipo === 'fixo' ? 'reduzindo robôs' : 'desligando robôs', tom: 'perigo', pulsar: true } : p.ligado ? { texto: 'ligado', tom: 'ok' } : { texto: 'desligado', tom: 'neutro' }}
            resumo="Desliga os robôs quando falta humano livre na URA."
            ligar={{ texto: 'Ligar pânico', perigo: true }}
            desligar={{ texto: 'Desligar', confirmar: { titulo: 'Desligar o pânico?', texto: 'O BenURA deixa de desligar os robôs quando a URA fica com poucos livres.' } }}
            rodape={p.motivo ? <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">Agora: {motivoLegivel(p.motivo)}</p> : undefined}>
            <ul className="grid list-disc gap-1.5 pl-5">
              <li><b>Nenhum livre:</b> desliga todos os robôs na hora, inclusive os em ligação.</li>
              <li><b>1 livre:</b> os robôs seguem até <b>{antesDeSair} s</b> antes de ele sair por ociosidade; aí os parados desligam e os em ligação terminam a chamada.</li>
              <li><b>1 livre fixo</b>: desliga <b>metade</b> dos robôs ligados e de novo a cada <b>{passoFixo} s</b> (fica pelo menos 1). Livre há <b>{fixoOcioso} min</b>, ou com a URA em <b>CALMA</b>, os robôs seguem até ele atender.</li>
            </ul>
          </Interruptor>
        ) : (
          <Cartao titulo="Pânico dos robôs" extra={<Selo tom="neutro">{modo === 'automatico' ? 'embutido no automático' : 'robôs desligados'}</Selo>}>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {modo === 'automatico'
                ? 'No automático, a proteção já vem junto: ninguém livre desliga todos na hora; com 1 livre, no máximo o teto de robôs.'
                : 'Com os robôs desligados pelo painel, o pânico não tem o que fazer.'}
            </p>
          </Cartao>
        )}
        {r.regraDoFixo && (
          <Interruptor comando="ura/regra-do-fixo" titulo="Regra do fixo"
            estado={r.regraDoFixo.ligado ? { texto: `ligada · ${r.regraDoFixo.elegiveisNaUraDeVez} na URA de vez`, tom: 'alerta' } : { texto: 'regra do ocioso (padrão)', tom: 'neutro' }}
            resumo={r.regraDoFixo.ligado ? 'Os elegíveis do dia ficam na URA de vez, como os fixos.' : 'Os elegíveis seguem a regra do ocioso; só os fixos ficam na URA de vez.'}
            ligar={{ texto: 'Ligar a regra do fixo', confirmar: { titulo: 'Elegíveis na URA de vez?', texto: 'Todos os elegíveis do dia (meta de ontem ou venda hoje acima da meta) ficam na URA o dia todo: a regra do ocioso não vale para eles, e livres no Ativo sobem sem precisar atender lá.' } }}
            desligar={{ texto: 'Voltar à regra do ocioso' }}>
            <p>Desligada (padrão): quem fica livre tempo demais na URA volta ao Ativo e sobe de novo ao atender lá. Os fixos de verdade continuam na URA de vez.</p>
            <p>Ligada: os elegíveis do dia viram fixos até o fim do dia. Vale na hora e fica até alguém trocar.</p>
          </Interruptor>
        )}
        {r.tetoDoMapa && (
          <Interruptor comando="robos/teto-do-mapa" titulo="Teto do mapa"
            estado={r.tetoDoMapa.ligado ? { texto: r.tetoDoMapa.agora != null ? `aplicado · até ${r.tetoDoMapa.agora} agora` : 'aplicado', tom: 'ok' } : { texto: 'só sugestão', tom: 'neutro' }}
            resumo={r.tetoDoMapa.ligado ? 'O automático não liga mais robôs que o teto do mapa de risco.' : 'O teto do mapa aparece, mas não muda os robôs.'}
            ligar={{ texto: 'Aplicar o teto do mapa' }}
            desligar={{ texto: 'Só sugestão' }}>
            <p>Com os livres de agora, até quantos robôs ficou na meta (1 callback de fila a cada 200 leads) nos últimos 30 dias. Com o teto ligado, o automático para ali, mesmo que a conta por livre dê mais.</p>
            <p>Sem amostra suficiente, ou com 41+ robôs na meta, não há teto: vale a conta de sempre. Só no modo automático.</p>
            <p>Com 2 ou mais <b>fixos</b> livres, todos livres há 2 min ou mais, o teto não vale: fica a regra de sempre (na calma, todos os robôs). Quem não é fixo não conta: sai da URA pelo ocioso.</p>
            {r.tetoDoMapa.tetos && <p>Tetos agora: {Object.entries(r.tetoDoMapa.tetos).map(([l, t]) => `${l} livre(s): ${t ?? 'sem teto'}`).join(' · ')}.</p>}
          </Interruptor>
        )}
        {r.bloqueioEmLigacao && (
          <Interruptor comando="robos/bloquear-desligamento" titulo="Bloquear desligamento de robôs em atendimento"
            estado={r.bloqueioEmLigacao.ligado ? { texto: 'bloqueado', tom: 'ok' } : { texto: 'desbloqueado', tom: 'neutro' }}
            resumo={r.bloqueioEmLigacao.ligado ? 'Nenhum robô em atendimento é desligado: ele termina a ligação e só então sai.' : 'Na emergência (ninguém livre na URA), os robôs são desligados mesmo em atendimento.'}
            ligar={{ texto: 'Bloquear', confirmar: { titulo: 'Bloquear o desligamento de robôs em atendimento?', texto: 'Na emergência (ninguém livre na URA), no pânico e ao desligar a automação, os robôs em ligação não são mais derrubados: terminam a chamada e saem logo depois. A ligação que chegar nesse meio tempo pode cair no callback.' } }}
            desligar={{ texto: 'Desbloquear' }}>
            <p>A Argus avisou que derrubar robô em ligação pode prejudicar a reputação e o desempenho da empresa. Bloqueado, o BenURA nunca desloga um robô que está em atendimento.</p>
            <p>Os robôs parados continuam saindo na hora. Os em ligação saem no ciclo seguinte ao fim da chamada. Ao desligar a automação, o painel espera até 15 min por eles.</p>
          </Interruptor>
        )}
        <Interruptor comando="ura/cheia" titulo="URA cheia"
          estado={cheia?.ligada ? { texto: `ligada desde ${horaCurta(cheia.desde)}`, tom: 'alerta' } : { texto: 'rodízio normal', tom: 'neutro' }}
          resumo="Quem atender no Ativo sobe para a URA, sem olhar meta ou venda."
          ligar={{ texto: 'Ligar a URA cheia', confirmar: { titulo: 'Ligar a URA cheia?', texto: 'Qualquer operador do Ativo que atender uma ligação sobe para a URA. Ninguém sobe só por estar no Ativo.' } }}
          desligar={{ texto: 'Voltar ao normal' }}>
          <p>A regra do ocioso continua valendo: quem fica livre o tempo todo volta ao Ativo e sobe de novo ao atender lá.</p>
          <p>Voltar ao normal: só sobe quem é elegível (meta de ontem, venda hoje ou fixo). Vale até desligar ou virar o dia.</p>
        </Interruptor>
        {/* [NOVO] junto da URA cheia: desligar o rodízio de saída (ninguém volta ao Ativo sozinho) */}
        {cheia?.ligada && (
          <Interruptor comando="ura/cheia/sem-saida" titulo="Rodízio de saída"
            estado={cheia.semSaida ? { texto: `desligado desde ${horaCurta(cheia.semSaidaDesde ?? cheia.desde)}`, tom: 'alerta' } : { texto: 'ligado (regra do ocioso)', tom: 'ok' }}
            resumo={cheia.semSaida ? 'Ninguém volta ao Ativo sozinho: quem entrou na URA fica.' : 'Quem fica livre tempo demais volta ao Ativo (regra do ocioso).'}
            ligar={{ texto: 'Desligar o rodízio de saída', confirmar: { titulo: 'Ninguém sai da URA?', texto: 'Com a URA cheia ligada, quem entrar na URA fica: o BenURA não devolve ninguém ao Ativo (nem pelo ocioso, nem por ficar offline). Mover à mão pelo painel continua valendo.' } }}
            desligar={{ texto: 'Religar o rodízio de saída' }}>
            <p>Só existe com a URA cheia ligada. Desligar a URA cheia, ou virar o dia, religa o rodízio de saída.</p>
          </Interruptor>
        )}
        {risco?.ativo && (
          <Interruptor comando="risco/desligar" titulo="Clientes de risco"
            estado={risco.desligaRobos?.ligado ? { texto: 'desliga os robôs', tom: 'perigo' } : { texto: 'só avisa', tom: 'ok' }}
            resumo={`${risco.perfis?.risco ?? 0} cliente(s) de risco entre ${risco.perfis?.clientes ?? 0} com perfil${risco.alertas?.length ? ` · ${risco.alertas.length} em ligação agora` : ''}.`}
            ligar={{ texto: 'Desligar robôs com cliente de risco', perigo: true }} desligar={{ texto: 'Só avisar' }}
            rodape={<BotaoAvisos />}>
            <p>Cliente que gerou callback ou atende muito o robô nos últimos dias. Quando um robô fala com ele, o aviso aparece no topo, com som e notificação.</p>
            {risco.perfis?.historicoAte && <p>Histórico até {dataBr(risco.perfis.historicoAte)}.</p>}
          </Interruptor>
        )}
      </div>
      {risco?.ativo && <ClientesDeRisco />}
    </>
  );
}

/**
 * [NOVO] Etapa 2 do mapa de risco, só sugestão: com os livres de agora, até quantos robôs ficou na meta
 * nos últimos 30 dias (aba Relatórios → mapa). Não muda os robôs: é para comparar com o automático.
 */
function TetoSugerido({ livres, ligados, aplicado }: { livres: number | null | undefined; ligados: number | null | undefined; aplicado: boolean }) {
  const { data } = useRelatorioPeriodo(30);
  const { teto, ponto } = tetoSugerido(pontosDoTeto(data?.mapaRisco, data?.motivosMapa), livres);
  const semLivre = livres == null || livres < 1;
  const texto = !data?.mapaRisco || semLivre ? '–' : teto == null ? '?' : teto === Infinity ? 'sem teto' : `até ${teto}`;
  const acima = teto != null && teto !== Infinity && ligados != null && ligados > teto;
  // [NOVO] a linha de baixo diz por que não há número: sem livre, pouca amostra ou fora da meta desde a menor faixa
  const legenda = !data?.mapaRisco ? 'carregando' : semLivre ? 'sem livre agora'
    : teto == null ? (ponto?.parou ? `fora da meta já em ${ponto.parou}` : 'pouca amostra')
      : teto === Infinity ? 'nada a cortar' : aplicado ? 'aplicado' : 'só sugestão';
  const dica = semLivre
    ? 'Sem gente livre agora: o automático já desliga os robôs.'
    : teto == null
      ? `O mapa ainda não sabe o teto com ${livres >= 4 ? '4 ou mais livres' : `${livres} livre(s)`}: ${ponto?.parou ? `nem ${ponto.parou} robôs ficou na meta` : 'pouca amostra'} nos últimos 30 dias. Sem teto, vale a conta de sempre.`
      : `Com ${livres >= 4 ? '4 ou mais livres' : `${livres} livre(s)`}, até onde ficou na meta (1 callback de fila a cada 200 leads) nos últimos 30 dias. ${aplicado ? 'Aplicado: o automático não passa dele.' : 'Só sugestão: não muda os robôs.'}`;
  return (
    <div title={dica}>
      <span className="rotulo block">Teto do mapa</span>
      <b className={clsx('text-2xl tabular-nums', acima ? 'text-amber-600 dark:text-amber-400' : teto == null ? 'text-slate-400' : '')}>{texto}</b>
      <span className="block text-[11px] text-slate-400">{legenda}</span>
    </div>
  );
}
