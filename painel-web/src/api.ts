/** Cliente da API do benura-painel. Escrita leva o cabeçalho X-Painel (o servidor exige). */

import type {
  ClienteDeRisco, ClienteWebhook, Componente, ConfiguracaoEmUso, Dia, EquipesParaFixar, EstadoAutomacao, MetricasHoje, ModoRobos, OndeTravado, PausaDaArgus, RespostaInterruptor, RelatorioDoPeriodo, ResultadoAcao, ResultadoEsteira, ResultadoRetomada, ResultadoTesteAviso,
  ResultadoTransferencia, ResumoLiberados, StatusDaUra, StatusRoteador, StatusUra, Visao,
} from './tipos';
import type { Papel, UsuarioDaSessao } from './sessao';

/** A sessão venceu ou não existe: a página volta para a entrada. */
export class SemSessao extends Error {
  constructor() {
    super('Entre com seu e-mail e senha');
  }
}

export type Metodo = 'GET' | 'POST' | 'PUT' | 'DELETE';

export async function pedir<T>(metodo: Metodo, url: string, corpo?: unknown): Promise<T> {
  const resposta = await fetch(url, {
    method: metodo,
    credentials: 'same-origin',
    headers: { 'X-Painel': '1', ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  let json: unknown = null;
  try {
    json = await resposta.json();
  } catch {
    /* sem corpo */
  }
  if (resposta.status === 401 && url !== '/api/entrar') throw new SemSessao();
  if (!resposta.ok) {
    const motivo = (json as { erro?: string } | null)?.erro;
    // [NOVO] sem motivo, com 502/503/504: a página de erro da Cloudflare (o túnel ou o painel não respondeu)
    if (!motivo && [502, 503, 504].includes(resposta.status)) throw new Error(`O servidor do BenURA não respondeu (HTTP ${resposta.status}). Veja a aba Serviços.`);
    throw new Error(motivo ?? `HTTP ${resposta.status}`);
  }
  return json as T;
}

/** Comandos da URA (lista fechada no servidor: src/painel/servicos.js). */
export type ComandoUra = 'panico' | 'ura/cheia' | 'ura/cheia/sem-saida' | 'risco/desligar' | 'ura/regra-do-fixo' | 'robos/teto-do-mapa' | 'robos/bloquear-desligamento';

export const api = {
  sessao: () => pedir<{ ok: true; usuario: UsuarioDaSessao; emergencia: boolean }>('GET', '/api/sessao'),
  /** [NOVO] a tela de entrada: e-mail e senha, ou só a senha (emergência, sem usuários) */
  entrada: () => pedir<{ emergencia: boolean; configurada: boolean }>('GET', '/api/entrada'),
  entrar: (email: string, senha: string) => pedir<{ ok: true }>('POST', '/api/entrar', email ? { email, senha } : { senha }),
  minhaSenha: (atual: string, nova: string) => pedir<{ ok: true }>('POST', '/api/minha-senha', { atual, nova }),
  // [NOVO] usuários (só administrador)
  usuarios: () => pedir<{ usuarios: Usuario[] }>('GET', '/api/usuarios'),
  configuracao: () => pedir<ConfiguracaoEmUso>('GET', '/api/configuracao'),
  criarUsuario: (u: { email: string; nome: string; papel: Papel; senha?: string }) => pedir<{ usuario: Usuario; senhaProvisoria: string | null }>('POST', '/api/usuarios', u),
  atualizarUsuario: (u: { id: string; nome?: string; papel?: Papel; ativo?: boolean }) => pedir<{ usuario: Usuario }>('PUT', '/api/usuarios', u),
  redefinirSenha: (id: string) => pedir<{ senhaProvisoria: string }>('POST', '/api/usuarios/senha', { id }),
  sair: () => pedir<{ ok: true }>('POST', '/api/sair'),
  visao: () => pedir<Visao>('GET', '/api/visao'),
  dia: () => pedir<Dia>('GET', '/api/dia'),
  roteador: () => pedir<StatusRoteador>('GET', '/api/roteador/status'),
  risco: () => pedir<{ clientes: ClienteDeRisco[] }>('GET', '/api/rodizio/perfis/risco'),
  comandoUra: (comando: ComandoUra, ligar: boolean) => pedir<RespostaInterruptor>(ligar ? 'POST' : 'DELETE', `/api/rodizio/${comando}`),
  colarEsteira: (texto: string) => pedir<ResultadoEsteira>('POST', '/api/roteador/manual', { texto }),
  limparEsteira: () => pedir<{ apagados: number }>('DELETE', '/api/roteador/manual'),
  recarregarVendas: () => pedir<{ mensagem: string }>('POST', '/api/roteador/recarregar'),
  automacao: (ligar: boolean) => pedir<EstadoAutomacao>('POST', ligar ? '/api/automacao/religar' : '/api/automacao/desligar'),
  componente: (app: Componente, ligar: boolean) => pedir<EstadoAutomacao>('POST', '/api/automacao/componente', { app, ligar }),
  simulacao: (ligada: boolean) => pedir<EstadoAutomacao>('POST', '/api/simulacao', { ligada }),
  testarAviso: () => pedir<ResultadoTesteAviso>('POST', '/api/notificacoes/testar'),
  clientesWebhook: () => pedir<{ clientes: ClienteWebhook[] }>('GET', '/api/webhooks/clientes'),
  cadastrarClienteWebhook: (c: { nome: string; url: string }) => pedir<ClienteWebhook & { segredo: string }>('POST', '/api/webhooks/clientes', c),
  testarClienteWebhook: (id: string) => pedir<{ ok: boolean; erro?: string }>('POST', '/api/webhooks/clientes/testar', { id }),
  removerClienteWebhook: (id: string) => pedir<{ removido: boolean }>('POST', '/api/webhooks/clientes/remover', { id }),
  // [NOVO] dois PCs: este PC pega a trava vencida do outro (ele caiu)
  assumir: () => pedir<{ ok: true }>('POST', '/api/trava/assumir'),
  // [NOVO]
  metricasHoje: () => pedir<MetricasHoje>('GET', '/api/metricas/hoje'),
  relatorioPeriodo: (dias: 7 | 30) => pedir<RelatorioDoPeriodo>('GET', dias === 30 ? '/api/relatorio/mes' : '/api/relatorio/semana'),
  statusUra: (pedido: { status?: StatusDaUra; modo: 'manual' | 'automatico' }) => pedir<StatusUra & { mudou: boolean }>('PUT', '/api/ura/status', pedido),
  transferirUraAtivo: () => pedir<ResultadoTransferencia>('POST', '/api/operadores/transferir-ura-ativo', {}),
  retomarRodizio: () => pedir<ResultadoRetomada>('POST', '/api/operadores/retomar-rodizio', {}),
  // [NOVO] modo dos robôs (aba URA e robôs)
  modoRobos: (modo: ModoRobos) => pedir<{ mudou: boolean; modo: ModoRobos }>('PUT', '/api/robos/modo', { modo }),
  // [NOVO] seleção manual de grupo de robôs (null para todos/automático)
  grupoRobos: (grupoId: number | null) => pedir<{ mudou: boolean; grupoId: number | null }>('PUT', '/api/robos/grupo', { grupoId }),
  // [NOVO] transferência de robôs entre grupos
  transferirGrupoRobos: (grupoOrigemId: number | null, grupoDestinoId: number) =>
    pedir<{ ok: boolean; transferidos: number; total: number; erros: Array<{ ramal: string; erro: string }>; grupoDestinoId: number }>('POST', '/api/robos/transferir-grupo', { grupoOrigemId, grupoDestinoId }),
  // [NOVO] Liberados da URA (aba Relatórios)
  liberadosUra: (data?: string) => pedir<ResumoLiberados>('GET', `/api/liberados-ura${data ? `?data=${data}` : ''}`),
  gerarLiberados: (data: string) => pedir<ResumoLiberados>('POST', '/api/liberados-ura/gerar', { data }),
  configLiberados: (c: { meta?: number; fixos?: string; horario?: string; data?: string }) => pedir<ResumoLiberados>('PUT', '/api/liberados-ura/config', c),
  enviarLiberados: (data: string) => pedir<{ ok: boolean; erro: string | null }>('POST', '/api/liberados-ura/enviar', { data }),
  // [NOVO] ações por atendente (Painel ARGUS)
  pausasDisponiveis: (ramal: string) => pedir<{ pausas: PausaDaArgus[] }>('POST', '/api/operadores/pausas', { ramal }),
  equipesParaFixar: (ramal: string) => pedir<EquipesParaFixar>('POST', '/api/operadores/equipes', { ramal }),
  acaoOperador: (pedido: PedidoAcao) => {
    const { acao, ...corpo } = pedido;
    return pedir<ResultadoAcao>('POST', `/api/operadores/${acao}`, corpo);
  },
};

/** [NOVO] um usuário do painel (o servidor nunca manda o hash da senha) */
export interface Usuario {
  id: string;
  email: string;
  nome: string;
  papel: Papel;
  ativo: boolean;
  senhaProvisoria: boolean;
  criadoEm: string;
  criadoPor: string | null;
  ultimoAcesso: string | null;
}

/** [NOVO] uma ação por atendente: a rota e o corpo (ramal, e o que a ação pede) */
export type PedidoAcao =
  | { acao: 'pausar'; ramal: string; idPausa: number }
  | { acao: 'sair-pausa' | 'ficar-disponivel' | 'deslogar' | 'liberar' | 'desafixar'; ramal: string }
  | { acao: 'fixar'; ramal: string; equipe: string | null }
  | { acao: 'mover'; ramal: string; para: OndeTravado; rodizio?: boolean };
