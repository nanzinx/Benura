/**
 * Aba "URA e robôs": no topo, o rodízio dos robôs ([NOVO] automático, só pânico ou
 * desligados); embaixo, os interruptores em dois assuntos (robôs e quem fica na URA), cada um com
 * uma chave liga/desliga, o que vale agora e a explicação longa no ⓘ; e os clientes de risco recolhidos.
 */

import { clsx } from 'clsx';
import { ArrowRightLeft, Bell, BellRing, Bot, Calculator, Info, LoaderCircle, Lock, PowerOff, Search, ShieldAlert, UsersRound } from 'lucide-react';
import { useId, useState, type ComponentType, type ReactNode } from 'react';
import type { ComandoUra } from '../api';
import { useComandoUra, useGrupoRobos, useModoRobos, useRelatorioPeriodo, useRisco, useTransferirGrupoRobos, useVisao } from '../dados';
import { pontosDoTeto, tetoSugerido } from '../mapa-risco';
import { dataBr, horaCurta, motivoLegivel } from '../formatos';
import { descreverCalculo } from '../calculo-robos';
import { BotaoFlyerUra } from '../componentes/FlyerUra';
import { StatusUra } from '../componentes/StatusUra';
import { ativarAvisos, avisosAtivos } from '../notificacoes';
import type { ModoRobos, SaudeRodizio } from '../tipos';
import { Botao, Cartao, ComoFunciona, Esqueleto, Recolhivel, Selo, Vazio, VerMais } from '../ui/base';
import { Campo, CAMPO, Dialogo } from '../ui/dialogo';
import { useRetorno } from '../ui/retorno';
import { semAcesso, usePode } from '../sessao';

interface Confirmar { titulo: string; texto: ReactNode; perigo?: boolean }

type Cor = 'ok' | 'alerta' | 'perigo';

/** Cor da chave ligada: verde no normal, âmbar no que muda a regra do dia, vermelho no que desliga robô. */
const CHAVE: Record<Cor, string> = { ok: 'bg-emerald-600', alerta: 'bg-amber-500', perigo: 'bg-red-600' };
const TEXTO_LIGADO: Record<Cor, string> = {
  ok: 'text-emerald-700 dark:text-emerald-300', alerta: 'text-amber-700 dark:text-amber-300', perigo: 'text-red-700 dark:text-red-300',
};

interface PropsLinha {
  titulo: string;
  /** uma linha: o que está valendo agora */
  resumo: ReactNode;
  /** a explicação longa (no ⓘ) */
  children?: ReactNode;
  rodape?: ReactNode;
  /** à direita: a chave ou um selo */
  controle?: ReactNode;
}

/** Uma linha dos controles: título com ⓘ, o que vale agora e o controle à direita. */
function Linha({ titulo, resumo, children, rodape, controle }: PropsLinha) {
  const [aberto, setAberto] = useState(false);
  const id = useId();
  return (
    <li className="px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h3 className="font-semibold">{titulo}</h3>
            {children && (
              <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} aria-controls={id}
                aria-label={`Como funciona: ${titulo}`} title="Como funciona"
                className={clsx('-my-1.5 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-azul-50 hover:text-azul-600 dark:hover:bg-noite-800 dark:hover:text-azul-300',
                  aberto ? 'text-azul-600 dark:text-azul-300' : 'text-slate-400')}>
                <Info className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <p className="mt-0.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{resumo}</p>
        </div>
        {controle && <div className="shrink-0">{controle}</div>}
      </div>
      {aberto && (
        <div id={id} className="mt-3 grid animate-entrar gap-1.5 rounded-lg bg-slate-50 px-3 py-2.5 text-sm leading-relaxed text-slate-700 dark:bg-noite-800/60 dark:text-slate-300">{children}</div>
      )}
      {rodape}
    </li>
  );
}

interface PropsInterruptor extends Omit<PropsLinha, 'controle'> {
  comando: ComandoUra;
  /** o comando está ligado no BenURA */
  ligado: boolean;
  /** a chave mostra o contrário do comando (o comando é "desligar o rodízio de saída") */
  invertido?: boolean;
  cor?: Cor;
  /** confirmações, pelo comando: ao ligar e ao desligar */
  aoLigar?: Confirmar & { botao: string };
  aoDesligar?: Confirmar & { botao: string };
}

/** Um interruptor: a chave à direita mostra como está e troca com um clique. */
function Interruptor({ comando, ligado, invertido = false, cor = 'ok', aoLigar, aoDesligar, ...linha }: PropsInterruptor) {
  const mutacao = useComandoUra(comando);
  const { confirmar } = useRetorno();
  const bloqueio = usePode('supervisor') ? null : semAcesso('supervisor');
  const chave = ligado !== invertido;
  const trocar = async () => {
    const c = ligado ? aoDesligar : aoLigar;
    if (c && !(await confirmar({ titulo: c.titulo, texto: c.texto, perigo: c.perigo, confirmar: c.botao }))) return;
    mutacao.mutate(!ligado);
  };
  return (
    <Linha {...linha} controle={(
      <button type="button" role="switch" aria-checked={chave} aria-label={linha.titulo} aria-busy={mutacao.isPending} disabled={mutacao.isPending || Boolean(bloqueio)}
        title={bloqueio ?? (chave ? 'Clique para desligar' : 'Clique para ligar')} onClick={trocar}
        className={clsx('flex min-h-10 flex-col-reverse items-end gap-1 text-xs font-semibold sm:-my-1 sm:flex-row sm:items-center sm:gap-2', bloqueio ? 'cursor-not-allowed opacity-60' : mutacao.isPending ? 'cursor-progress' : 'cursor-pointer')}>
        <span className={clsx('text-right sm:w-16', chave ? TEXTO_LIGADO[cor] : 'text-slate-500 dark:text-slate-400')}>{chave ? 'Ligado' : 'Desligado'}</span>
        <span className={clsx('relative inline-flex h-6 w-11 rounded-full transition-colors motion-reduce:transition-none', chave ? CHAVE[cor] : 'bg-slate-300 dark:bg-noite-600')}>
          <span className={clsx('absolute top-0.5 left-0.5 flex size-5 items-center justify-center rounded-full bg-white text-slate-500 shadow transition-transform motion-reduce:transition-none', chave && 'translate-x-5')}>
            {mutacao.isPending ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : bloqueio ? <Lock className="size-3" aria-hidden /> : null}
          </span>
        </span>
      </button>
    )} />
  );
}

/** Um assunto (robôs, pessoas), com os seus interruptores um embaixo do outro. */
function Grupo({ titulo, linha, Icone, children }: { titulo: string; linha: string; Icone: ComponentType<{ className?: string }>; children: ReactNode }) {
  return (
    <section className="cartao min-w-0 p-0!">
      <header className="flex items-center gap-3 border-b border-slate-100 px-5 py-4 dark:border-noite-800">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-azul-50 text-azul-600 dark:bg-noite-800 dark:text-azul-300"><Icone className="size-5" /></span>
        <div className="min-w-0">
          <h2 className="font-semibold">{titulo}</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">{linha}</p>
        </div>
      </header>
      <ul className="divide-y divide-slate-100 dark:divide-noite-800">{children}</ul>
    </section>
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
  const comRobos = gruposDisponiveis.filter((g) => g.robos > 0);
  const grupoVazio = comRobos.length ? gruposDisponiveis.find((g) => g.id === grupoEscolhido && !g.robos) : undefined;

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
          {modo === 'automatico' && <TetoSugerido livres={r.termometro?.livresAgora} ligados={robos?.ligados} aplicado={Boolean(r.tetoDoMapa?.ligado)} valendo={r.tetoDoMapa?.agora} />}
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
      {grupoVazio && (
        <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
          O grupo ativo ({grupoVazio.nome}) está sem robôs, então o BenURA não tem o que ligar. Os robôs estão em {comRobos.map((g) => `${g.nome} (${g.robos})`).join(', ')}: troque o "Grupo ativo".
        </p>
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
          <p><b>Só pânico:</b> como antes — quem liga é a supervisão, pela Argus; o BenURA só desliga nas regras do pânico (abaixo).</p>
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
    <div className="mt-1 -ml-4 flex flex-wrap items-center gap-2">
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
      <div className="mb-5 grid items-start gap-5 lg:grid-cols-2">
        <Grupo titulo="Robôs" linha="Quando o BenURA pode desligar ou limitar os robôs" Icone={Bot}>
          {modo === 'panico' && p ? (
            <Interruptor comando="panico" titulo="Pânico" ligado={p.ligado} cor="ok"
              resumo={p.ligado ? 'Desliga os robôs quando falta humano livre na URA.' : 'Os robôs seguem ligados mesmo sem humano livre na URA.'}
              aoDesligar={{ botao: 'Desligar', titulo: 'Desligar o pânico?', texto: 'O BenURA deixa de desligar os robôs quando a URA fica com poucos livres.' }}
              rodape={p.ativoAgora || p.motivo ? (
                <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                  {p.ativoAgora ? (p.tipo === 'fixo' ? 'Reduzindo robôs agora' : 'Desligando robôs agora') : 'Agora'}{p.motivo && <>: {motivoLegivel(p.motivo)}</>}
                </p>
              ) : undefined}>
            <ul className="grid list-disc gap-1.5 pl-5">
              <li><b>Nenhum livre:</b> desliga todos os robôs na hora, inclusive os em ligação.</li>
              <li><b>1 livre:</b> os robôs seguem até <b>{antesDeSair} s</b> antes de ele sair por ociosidade; aí os parados desligam e os em ligação terminam a chamada.</li>
              <li><b>1 livre fixo</b>: desliga <b>metade</b> dos robôs ligados e de novo a cada <b>{passoFixo} s</b> (fica pelo menos 1). Livre há <b>{fixoOcioso} min</b>, ou com a URA em <b>CALMA</b>, os robôs seguem até ele atender.</li>
            </ul>
            </Interruptor>
          ) : (
            <Linha titulo="Pânico" controle={<Selo tom="neutro">{modo === 'automatico' ? 'já incluído' : 'sem uso'}</Selo>}
              resumo={modo === 'automatico'
                ? 'No automático a proteção é sempre ativa: sem ninguém livre, desliga todos; com 1 livre, respeita o teto.'
                : 'Com os robôs desligados pelo painel, o pânico não tem o que fazer.'} />
          )}
          {r.bloqueioEmLigacao && (
            <Interruptor comando="robos/bloquear-desligamento" titulo="Não derrubar robô em ligação" ligado={r.bloqueioEmLigacao.ligado}
              resumo={r.bloqueioEmLigacao.ligado ? 'O robô termina a ligação e só então desliga.' : 'Sem ninguém livre na URA, o robô é desligado mesmo no meio da ligação.'}
              aoLigar={{ botao: 'Não derrubar', titulo: 'Bloquear o desligamento de robôs em atendimento?', texto: 'Na emergência (ninguém livre na URA), no pânico e ao desligar a automação, os robôs em ligação não são mais derrubados: terminam a chamada e saem logo depois. A ligação que chegar nesse meio tempo pode cair no callback.' }}
              aoDesligar={{ botao: 'Permitir derrubar', perigo: true, titulo: 'Permitir derrubar robô em ligação?', texto: 'Na emergência (ninguém livre na URA), os robôs voltam a ser desligados mesmo no meio de uma ligação.' }}>
            <p>A Argus avisou que derrubar robô em ligação pode prejudicar a reputação e o desempenho da empresa. Bloqueado, o BenURA nunca desloga um robô que está em atendimento.</p>
            <p>Os robôs parados continuam saindo na hora. Os em ligação saem no ciclo seguinte ao fim da chamada. Ao desligar a automação, o painel espera até 15 min por eles.</p>
            </Interruptor>
          )}
          {r.tetoDoMapa && (
            <Interruptor comando="robos/teto-do-mapa" titulo="Teto do mapa" ligado={r.tetoDoMapa.ligado}
              resumo={r.tetoDoMapa.ligado
                ? <>O automático não passa do teto do mapa de risco{r.tetoDoMapa.agora != null && <>: <b>até {r.tetoDoMapa.agora} robôs agora</b></>}.</>
                : 'O teto do mapa aparece só como sugestão e não muda os robôs.'}>
            <p>Com os livres de agora, até quantos robôs ficou na meta (1 callback de fila a cada 200 leads) nos últimos 30 dias. Ligado, o automático para ali, mesmo que a conta por livre dê mais.</p>
            <p>Sem amostra suficiente, ou com 41+ robôs na meta, não há teto: vale a conta de sempre. Só no modo automático.</p>
            <p>Se nem com poucos robôs ficou na meta, começa baixo: 10 robôs com 1 livre, 20 com 2, 30 com 3 e 40 com 4 ou mais. Com gente livre e nenhuma ligação derivando, o teto sobe 10 robôs a cada 30 s; quando alguém recebe uma ligação, volta ao começo. Na URA agressiva não sobe.</p>
            <p>Com 2 ou mais <b>fixos</b> livres, todos livres há 2 min ou mais, o teto não vale: fica a regra de sempre (na calma, todos os robôs). Quem não é fixo não conta: sai da URA pelo ocioso.</p>
            {r.tetoDoMapa.tetos && <p>Tetos agora: {Object.entries(r.tetoDoMapa.tetos).map(([l, t]) => `${l} livre(s): ${t ?? 'sem teto'}`).join(' · ')}.</p>}
            </Interruptor>
          )}
          {risco?.ativo && (
            <Interruptor comando="risco/desligar" titulo="Desligar com cliente de risco" ligado={Boolean(risco.desligaRobos?.ligado)} cor="perigo"
              resumo={(
                <>
                  {risco.desligaRobos?.ligado ? 'Cliente de risco na linha desliga os robôs parados.' : 'Cliente de risco na linha só gera aviso.'}
                  {risco.alertas?.length ? <b className="block text-amber-700 dark:text-amber-300">{risco.alertas.length} em ligação agora</b> : null}
                </>
              )}
              aoLigar={{ botao: 'Desligar robôs', perigo: true, titulo: 'Desligar robôs com cliente de risco?', texto: 'Sempre que um cliente de risco estiver em ligação, os robôs parados desligam na hora.' }}
              rodape={<BotaoAvisos />}>
            <p>Cliente que gerou callback ou atende muito o robô nos últimos dias. Quando um robô fala com ele, o aviso aparece no topo, com som e notificação.</p>
            <p>{(risco.perfis?.risco ?? 0).toLocaleString('pt-BR')} cliente(s) de risco entre {(risco.perfis?.clientes ?? 0).toLocaleString('pt-BR')} com perfil.</p>
            {risco.perfis?.historicoAte && <p>Histórico até {dataBr(risco.perfis.historicoAte)}.</p>}
            </Interruptor>
          )}
        </Grupo>
        <Grupo titulo="Quem fica na URA" linha="Quem sobe do Ativo e quem volta" Icone={UsersRound}>
          <Interruptor comando="ura/cheia" titulo="URA cheia" ligado={Boolean(cheia?.ligada)} cor="alerta"
            resumo={cheia?.ligada
              ? `Quem atender no Ativo sobe para a URA, sem olhar meta ou venda. Ligada desde ${horaCurta(cheia.desde)}.`
              : 'Rodízio normal: só sobe quem bateu a meta, vendeu hoje ou é fixo.'}
            rodape={cheia?.ligada ? <div className="mt-3"><BotaoFlyerUra /></div> : undefined}
            aoLigar={{ botao: 'Ligar a URA cheia', titulo: 'Ligar a URA cheia?', texto: 'Qualquer operador do Ativo que atender uma ligação sobe para a URA. Ninguém sobe só por estar no Ativo.' }}>
            <p>A regra do ocioso continua valendo: quem fica livre o tempo todo volta ao Ativo e sobe de novo ao atender lá.</p>
            <p>Desligada: só sobe quem é elegível (meta de ontem, venda hoje ou fixo). Vale até desligar ou virar o dia.</p>
          </Interruptor>
          {/* [NOVO] junto da URA cheia: desligar o rodízio de saída (ninguém volta ao Ativo sozinho) */}
          {cheia?.ligada && (
            <Interruptor comando="ura/cheia/sem-saida" titulo="Rodízio de saída" ligado={Boolean(cheia.semSaida)} invertido
              resumo={cheia.semSaida ? `Ninguém volta ao Ativo sozinho: quem entrou na URA fica. Desligado desde ${horaCurta(cheia.semSaidaDesde ?? cheia.desde)}.` : 'Quem fica livre tempo demais volta ao Ativo (regra do ocioso).'}
              aoLigar={{ botao: 'Desligar o rodízio de saída', titulo: 'Ninguém sai da URA?', texto: 'Com a URA cheia ligada, quem entrar na URA fica: o BenURA não devolve ninguém ao Ativo (nem pelo ocioso, nem por ficar offline). Mover à mão pelo painel continua valendo.' }}>
              <p>Só existe com a URA cheia ligada. Desligar a URA cheia, ou virar o dia, religa o rodízio de saída.</p>
            </Interruptor>
          )}
          {r.regraDoFixo && (
            <Interruptor comando="ura/regra-do-fixo" titulo="Regra do fixo" ligado={r.regraDoFixo.ligado} cor="alerta"
              resumo={r.regraDoFixo.ligado
                ? <>Os elegíveis do dia ficam na URA o dia todo, como os fixos: <b>{r.regraDoFixo.elegiveisNaUraDeVez} agora</b>.</>
                : 'Só os fixos ficam na URA o dia todo. Os elegíveis voltam ao Ativo quando ficam ociosos.'}
              aoLigar={{ botao: 'Ligar a regra do fixo', titulo: 'Elegíveis na URA de vez?', texto: 'Todos os elegíveis do dia (meta de ontem ou venda hoje acima da meta) ficam na URA o dia todo: a regra do ocioso não vale para eles, e livres no Ativo sobem sem precisar atender lá.' }}>
            <p>Desligada (padrão): quem fica livre tempo demais na URA volta ao Ativo e sobe de novo ao atender lá. Os fixos de verdade continuam na URA de vez.</p>
            <p>Ligada: os elegíveis do dia viram fixos até o fim do dia. Vale na hora e fica até alguém trocar.</p>
            </Interruptor>
          )}
        </Grupo>
      </div>
      {risco?.ativo && <ClientesDeRisco />}
    </>
  );
}

/**
 * [NOVO] Etapa 2 do mapa de risco, só sugestão: com os livres de agora, até quantos robôs ficou na meta
 * nos últimos 30 dias (aba Relatórios → mapa). Não muda os robôs: é para comparar com o automático.
 */
function TetoSugerido({ livres, ligados, aplicado, valendo }: { livres: number | null | undefined; ligados: number | null | undefined; aplicado: boolean; valendo?: number | null }) {
  const { data } = useRelatorioPeriodo(30);
  const sugerido = tetoSugerido(pontosDoTeto(data?.mapaRisco, data?.motivosMapa), livres);
  const semLivre = livres == null || livres < 1;
  // [NOVO] aplicado: o número é o que o automático usa agora (com o limite baixo e a subida da URA parada)
  const doServidor = aplicado && !semLivre && valendo != null;
  const teto = doServidor ? valendo : sugerido.teto;
  const { ponto } = sugerido;
  const texto = !data?.mapaRisco || semLivre ? '–' : teto == null ? '?' : teto === Infinity ? 'sem teto' : `até ${teto}`;
  const acima = teto != null && teto !== Infinity && ligados != null && ligados > teto;
  // [NOVO] a linha de baixo diz por que não há número: sem livre, pouca amostra ou fora da meta desde a menor faixa
  const legenda = !data?.mapaRisco ? 'carregando' : semLivre ? 'sem livre agora'
    : teto == null ? (ponto?.parou ? `fora da meta já em ${ponto.parou}` : 'pouca amostra')
      : teto === Infinity ? 'nada a cortar' : aplicado ? 'aplicado' : 'só sugestão';
  const dica = semLivre
    ? 'Sem gente livre agora: o automático já desliga os robôs.'
    : doServidor
      ? 'O automático não passa deste número. Com gente livre e nenhuma ligação derivando, ele sobe aos poucos; quando alguém recebe uma ligação, volta ao começo.'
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
