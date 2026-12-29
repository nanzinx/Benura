/** Formatos que o benura-painel devolve (veja src/painel/servidor.js e o /health do rodízio). */

export type Classe = 'livre' | 'atendimento' | 'outro' | 'offline' | 'erro';

/** [NOVO] modo dos robôs: o BenURA liga e desliga, só desliga no pânico, ou mantém desligados */
export type ModoRobos = 'automatico' | 'panico' | 'desligados';

export interface OperadorNaUra {
  ramal: string;
  nome: string | null;
  classe: Classe | null;
  livreDesde: string | null;
  emCarencia: boolean;
  fixo: boolean;
  /** [NOVO] robô (operador virtual) na lista da URA: fora das contagens de humanos */
  virtual?: boolean;
  /** [NOVO] tipo da pausa (descricaoPausa da Argus), quando em pausa */
  pausa?: string | null;
  /** [NOVO] desde quando está no status (tempoStatus da Argus; livre: desde que ficou livre) */
  statusDesde?: string | null;
  /** [NOVO] travado à mão pelo painel (o rodízio não mexe até liberarem) */
  travado?: OndeTravado | null;
  /** [NOVO] mexido à mão "no rodízio" hoje: sem trava, segue o rodízio */
  noRodizio?: boolean;
  /** [NOVO] quanto falta para voltar ao Ativo, ou por que não volta (só para quem está livre) */
  saida?: SaidaDaUra | null;
}

/** [NOVO] src/domain/rodizio.js: saidaDaUra */
export interface SaidaDaUra { emMs: number | null; limiteMs: number; motivo: string | null }

/** [NOVO] onde a supervisão travou o atendente à mão */
export type OndeTravado = 'ativo' | 'ura';

/** [NOVO] quem não está logado agora, na URA ou nos grupos do Ativo */
export interface OperadorDeslogado {
  ramal: string;
  nome: string | null;
  grupo: string | null;
  local: OndeTravado;
  travado: OndeTravado | null;
  noRodizio?: boolean;
  fixo?: boolean;
  fixoPainel?: FixoPeloPainel | null;
}

/** [NOVO] tornado fixo pelo menu do atendente (vale até alguém tirar) */
export interface FixoPeloPainel { equipe: string | null; desde: string }

/** [NOVO] POST /api/operadores/equipes */
export interface EquipesParaFixar {
  equipes: Array<{ nome: string; grupo: string | null; fixa: boolean }>;
  /** o supervisor dele na Argus agora */
  atual: string | null;
}

/** [NOVO] Painel ARGUS: URA e grupos do Ativo (sem Digital nem contas de teste) */
export interface OperadorOnline {
  ramal: string;
  nome: string | null;
  grupo: string | null;
  local: 'ura' | 'ativo';
  classe: 'livre' | 'atendimento' | 'outro';
  /** o texto da Argus: a pausa (Almoço, Banheiro…) ou o status (Livre, Disc. Manual…) */
  estado: string | null;
  pausa: string | null;
  desde: string | null;
  /** Preditivo ou Manual */
  origem: string | null;
  travado?: OndeTravado | null;
  noRodizio?: boolean;
  fixo?: boolean;
  fixoPainel?: FixoPeloPainel | null;
}

/** [NOVO] relatório do dia por atendente (só o tempo no grupo da URA) */
export interface AtendenteDoDia {
  ramal: string;
  nome: string | null;
  primeiroEm: string | null;
  ultimoEm: string | null;
  livreMin: number;
  atendimentoMin: number;
  outroMin: number;
  pausaMin: number;
  pausasMin: Record<string, number>;
  pausaPct: number;
  atendimentos: number;
  pausasEstouradas: number;
  maiorEsperaSeg: number;
}

/** [NOVO] resposta das ações por atendente */
export interface ResultadoAcao {
  ok: boolean;
  simulado?: boolean;
  jaEstava?: boolean;
  estavaTravado?: boolean;
  /** fixar: ainda no Ativo, sobe quando ficar livre */
  pendente?: boolean;
  descStatus?: string | null;
}

export interface PausaDaArgus {
  idPausa: number;
  pausaDesc: string;
}

export interface Interruptor {
  ligado: boolean;
  desde: string | null;
}

export type EstadoTermometro = 'medindo' | 'calma' | 'normal' | 'agressiva';
export type StatusDaUra = 'calma' | 'normal' | 'agressiva';

/** Termômetro automático (src/rodizio/termometro-ura.js; faixas em src/config/uraThresholds.js). */
export interface Termometro {
  estado: EstadoTermometro;
  desde: string | null;
  /** espera média dos humanos livres por uma ligação, em segundos (null = sem dado) */
  esperaSeg: number | null;
  atendimentos: number;
  livresAgora: number;
  callbacks: number;
  janelaMin: number;
  faixas: { estado: StatusDaUra; deSeg: number }[];
}

/** [NOVO] Status da URA que vale para o pânico (src/rodizio/status-ura.js). */
export interface StatusUra {
  status: EstadoTermometro;
  modo: 'automatico' | 'manual';
  desde: string | null;
  por: string | null;
  automatico: Termometro | null;
}

/** [NOVO] Robôs por livre pela taxa real de derivação (últimos 30 min), pela meta do status da URA. */
export interface CalculoRobos {
  fonte: 'taxa' | 'medindo' | 'manual';
  status: string;
  esperaAlvoS: number;
  min: number;
  max: number;
  /** derivações por robô ligado por minuto */
  taxa: number | null;
  /** a conta antes do piso e do teto */
  bruto: number | null;
  porLivre: number | null;
  limitadoPor: 'piso' | 'teto' | null;
  /** [NOVO] com este tanto de livres, todos os robôs (0 = nunca) */
  todosComLivres?: number;
  derivacoes30: number;
  roboMinutos30: number;
}

/** [NOVO] A Argus vista por um serviço nos últimos 15 min (src/integrations/argus/saude-argus.js). */
export interface SaudeArgus {
  janelaMin: number;
  chamadas: number;
  erros: number;
  /** pedidos de desacelerar (HTTP 429) */
  limites: number;
  /** não saíram por causa da pausa */
  seguradas: number;
  lentas: number;
  msMedio: number | null;
  ultimoErro: { em: string; texto: string } | null;
  ultimoLimiteEm: string | null;
  pausaAte: string | null;
}

/** [NOVO] /health do benura-robos (os robôs num serviço próprio). */
export interface SaudeRobos {
  papel?: 'robos' | 'desativado';
  uptime?: number;
  lastLoopUra?: string;
  robos?: SaudeRodizio['robos'];
  retratoDaUra?: { fresco: boolean; haMs: number | null; lendoSozinho: boolean };
  saudeArgus?: SaudeArgus | null;
}

export interface SaudeRodizio {
  /** [NOVO] tudo (robôs aqui) ou pessoas (robôs no benura-robos) */
  papel?: 'tudo' | 'pessoas';
  /** [NOVO] no de pessoas: o benura-robos respondendo, e se a rede de segurança agiu */
  servicoDosRobos?: { respondendo: boolean; respondeuEm: string | null; emergencia: boolean } | null;
  saudeArgus?: SaudeArgus | null;
  lastLoopUra?: string;
  uptime?: number;
  dryRun?: boolean;
  uraAgora?: OperadorNaUra[];
  /** [NOVO] Painel ARGUS */
  operadoresOnline?: OperadorOnline[];
  operadoresDeslogados?: OperadorDeslogado[];
  fixosPermanentes?: string[];
  /** [NOVO] Grupos de robôs da URA identificados (id, nome, quantidade de robôs) */
  gruposRobos?: Array<{ id: number; nome: string; robos: number }>;
  /** [NOVO] Todos os grupos de robôs disponíveis para seleção */
  gruposRobosDisponiveis?: Array<{ id: number; nome: string; robos: number }>;
  /** [NOVO] Grupo de robôs manualmente selecionado (ou null para todos/automático) */
  grupoRobos?: { grupoId: number | null; desde: string | null; por: string | null; escolhido: boolean } | null;
  robos?: {
    ligados: number | null; total?: number; alvo?: number | null;
    /** [NOVO] modo escolhido no painel (sem escolha: o ROBOS_MODO do .env) */
    modo?: ModoRobos; modoDesde?: string | null; modoPor?: string | null;
    porLivre?: number; porLivreComStatus?: number;
    /** [NOVO] teto com 1 livre (o do status, na conta pela taxa) */
    maxComUmLivre?: number | null;
    /** [NOVO] a conta pela taxa real (null com ROBOS_CALCULO=fixo) */
    calculo?: CalculoRobos | null;
  };
  uraCheia?: { ligada: boolean; desde: string | null; semSaida?: boolean; semSaidaDesde?: string | null };
  /** [NOVO] botão "Regra do fixo": elegíveis do dia na URA de vez (desligado = regra do ocioso) */
  regraDoFixo?: (Interruptor & { elegiveisNaUraDeVez: number }) | null;
  /** [NOVO] botão "Teto do mapa": o automático não liga mais robôs que o teto do mapa de risco */
  tetoDoMapa?: (Interruptor & { tetos: Record<string, number | null> | null; agora: number | null }) | null;
  /** [NOVO] botão "Bloquear desligamento de robôs em atendimento" */
  bloqueioEmLigacao?: Interruptor | null;
  /** [NOVO] URA calma com URA cheia: de min a max livres; faltando, sobem os mais antigos do Ativo */
  uraCheiaLivres?: { ativa: boolean; min: number | null; max: number | null; contados: number; esperandoAtender: string[] };
  panico?: Interruptor & {
    modo: boolean;
    ativoAgora: string | null;
    motivo: string | null;
    tipo?: 'zero' | 'saindo' | 'fixo' | null;
    antesDeSairMs?: number;
    fixoOciosoMs?: number | null;
    fixoReduzirMs?: number | null;
    /** A regra do fixo está relaxada agora (URA calma). */
    passivaAgora?: boolean;
  };
  termometro?: Termometro | null;
  statusUra?: StatusUra | null;
  /** [NOVO] quantos o "Alocar Todos no Ativo" moveria (o filtro é do backend) */
  transferenciaUraAtivo?: { elegiveis: number; fixos: number; uraCheiaLigada: boolean };
  /** [NOVO] "Alocar Todos no Ativo" segura todos lá até "Retomar rodízio da URA" (null = sem lista de elegíveis) */
  retencaoAtivo?: { ativa: boolean; desde: string | null; por: string | null; elegiveisParaVoltar: number | null };
  /** [NOVO] limites das pausas em minutos (src/config/pausas.js) */
  pausasLimitesMin?: Record<string, number>;
  relatorio?: RelatorioDoDia | null;
}

export interface HoraDoRelatorio {
  hora: string;
  livresMin: number;
  derivacoes: number;
  esperaPorDerivacaoSeg: number | null;
  /** [NOVO] TME da hora: média do tempo livre antes de cada ligação; e a soma e a quantidade, para o total */
  tmeSeg?: number | null;
  esperaSomaSeg?: number;
  esperaQtd?: number;
  ociosoSemRobosMin: number;
  panicoMin: number;
  calmaMin: number;
  agressivaMin: number;
  /** [NOVO] para a barra do status hora a hora */
  normalMin?: number;
  medindoMin?: number;
  leadsDerivados?: number;
  transbordos?: number;
}

/** Relatório do dia (src/rodizio/estatisticas-dia.js). Minutos com uma casa. */
export interface RelatorioDoDia {
  dia: string;
  livresMin: number;
  derivacoes: number;
  esperaPorDerivacaoSeg: number | null;
  ociosoSemRobosMin: number;
  panicoMin: Record<'zero' | 'saindo' | 'fixo', number>;
  panicoVezes: Record<'zero' | 'saindo' | 'fixo', number>;
  termometroMin: Record<EstadoTermometro, number>;
  leadsDerivados?: number;
  transbordos?: number;
  transbordosPorMotivo?: Record<string, number>;
  filaMediaSeg?: number | null;
  /** [NOVO] minutos em pausa por tipo, hoje */
  pausasMin?: Record<string, number>;
  /** [NOVO] por atendente, hoje */
  porAtendente?: AtendenteDoDia[];
  /** [NOVO] o dia anterior com dados e a média dos últimos 7 dias */
  comparacao?: { anterior: TotaisDoDia | null; semana: (Omit<TotaisDoDia, 'dia' | 'derivacoes' | 'esperaSomaSeg' | 'esperaQtd' | 'livresMin'> & { dias: number }) | null };
  horas: HoraDoRelatorio[];
}

/** [NOVO] Relatório de 7 ou 30 dias (GET /api/relatorio/semana | /mes): um item por dia com dados, hoje incluído. */
export interface DiaDoPeriodo {
  dia: string;
  hoje?: boolean;
  transbordos: number;
  leadsDerivados: number;
  derivacoes: number;
  tmeSeg: number | null;
  oplSeg: number | null;
  livresMin: number;
  torMin: number;
  tpaMin: number;
  calmaMin: number;
  normalMin: number;
  agressivaMin: number;
  medindoMin: number;
  robosLigadosMedia: number | null;
}

/** [NOVO] Somas do período; TME e OPL pelas somas; TOR, TPA, transbordos e leads também por dia. */
export interface TotaisDoPeriodo {
  dias: number;
  /** dias sem hoje: as médias por dia usam só estes */
  diasCompletos?: number;
  transbordos: number;
  leadsDerivados: number;
  derivacoes: number;
  livresMin: number;
  torMin: number;
  tpaMin: number;
  torMinDia: number;
  tpaMinDia: number;
  transbordosDia: number;
  leadsDia: number;
  calmaMin: number;
  normalMin: number;
  agressivaMin: number;
  medindoMin: number;
  tmeSeg: number | null;
  oplSeg: number | null;
}

export interface AtendenteDoPeriodo {
  ramal: string;
  nome: string | null;
  dias: number;
  atendimentos: number;
  livreMin: number;
  atendimentoMin: number;
  pausaMin: number;
}

/** [NOVO] Sugestões de ajuste (src/domain/sugestoes.js): só sugerem, nunca mudam nada. */
export interface Sugestao {
  tipo: 'comparacao' | 'aviso' | 'progresso' | 'semana';
  texto: string;
}

/** [NOVO] Mapa de risco dos robôs: "livres|robôs|status" → leads, callbacks de fila e invisíveis. */
export type StatusDoMapa = 'calma' | 'normal' | 'agressiva' | 'medindo';
export type MapaDeRisco = Record<string, { leads: number; fila: number; invisiveis: number }>;
export interface CelulaDoMapa { livres: string; robos: string; leads: number; fila: number; invisiveis: number }
/** [NOVO] Por que os callbacks de fila (o raio-x): derivações juntas, URA sem livre, carência. */
export type MotivoDaFila = 'juntas' | 'semLivre' | 'carencia';
export type MotivosDoMapa = Record<string, Partial<Record<MotivoDaFila, number>>>;

export interface RelatorioDoPeriodo {
  tamanho: 7 | 30;
  desde: string;
  dias: DiaDoPeriodo[];
  totais: TotaisDoPeriodo;
  /** o período anterior, do mesmo tamanho (null sem dados) */
  anterior: TotaisDoPeriodo | null;
  porAtendente: AtendenteDoPeriodo[];
  sugestoes: Sugestao[];
  /** [NOVO] mapa de risco do período (sem ele, servidor antigo) e as ligações sem foto da URA */
  mapaRisco?: MapaDeRisco;
  semFotoNoMapa?: number;
  /** [NOVO] por célula, os motivos dos callbacks de fila */
  motivosMapa?: MotivosDoMapa;
}

/** [NOVO] Os totais de um dia passado (histórico do relatório). */
export interface TotaisDoDia {
  dia: string;
  transbordos: number;
  leadsDerivados: number;
  derivacoes: number;
  esperaSomaSeg: number;
  esperaQtd: number;
  livresMin: number;
  torMin: number;
  tpaMin: number;
  calmaMin: number;
  tmeSeg: number | null;
  oplSeg: number | null;
}

/** [NOVO] GET /api/metricas/hoje (00:00 até agora). */
export interface MetricasHoje {
  dia: string | null;
  leadsDerivadosHoje: number | null;
  transbordosHoje: number | null;
  transbordosPorMotivo: Record<string, number>;
  filaClienteMediaSeg: number | null;
  esperaLivresSeg: number | null;
  /** a API da Argus não traz a fila em tempo real: null até haver fonte */
  emFilaAgora: number | null;
  ultimoWebhookEncerramento: string | null;
  /** [NOVO] a última ligação contada (webhook ou relatório de ligações da Argus) */
  ultimoEncerramento?: { em: string; fonte: 'webhook' | 'relatório' } | null;
}

/** [NOVO] POST /api/operadores/retomar-rodizio */
export interface ResultadoRetomada {
  movidos: string[];
  erros: { ramal: string; erro: string }[];
  /** sem lista de elegíveis: ninguém foi movido, o rodízio gira todos */
  semLista: boolean;
  mudou: boolean;
}

/** [NOVO] POST /api/operadores/transferir-ura-ativo */
export interface ResultadoTransferencia {
  movidos: string[];
  ignorados: { ramal: string; nome: string | null; motivo: string }[];
  erros: { ramal: string; nome: string | null; erro: string }[];
  uraCheiaDesligada: boolean;
}

export interface SaudeRoteador { uptime?: number; cargaInicialFeita?: boolean; ultimoMonitoramento?: string | null; saudeArgus?: SaudeArgus | null }
export interface SaudeRotinas { uptime?: number; ultimaExecucao?: string | null }

export interface Servico<T extends { uptime?: number } = { uptime?: number }> {
  nome: string;
  online: boolean;
  ms: number;
  dados: T | null;
}

export interface AlertaDeRisco {
  id: string;
  robo: string | null;
  mascara: string;
  atendeu: number;
  callbacks: number;
  motivos: string[];
  inicio: string;
}

export interface Alertas {
  ativo: boolean;
  alertas: AlertaDeRisco[];
  desligaRobos?: Interruptor;
  perfis?: { clientes: number; historicoAte: string | null; risco: number };
}

/** Botão "Desligar automação" (src/painel/automacao.js). */
export interface EstadoAutomacao {
  estado: 'ligada' | 'desligando' | 'desligada' | 'religando' | 'reiniciando';
  etapa: string | null;
  desde: string | null;
  por: string | null;
  aviso: string | null;
  /** Botão "Modo simulação" (DRY_RUN): a escolha do painel; fixaPeloEnv = DRY_RUN=1 no .env. */
  simulacao?: { escolhida: boolean; fixaPeloEnv: boolean; desde: string | null; por: string | null };
  /** [NOVO] componentes desligados à mão (só os desligados aparecem) */
  componentes?: Partial<Record<Componente, { desligado: true; desde: string | null; por: string | null }>>;
}

/** [NOVO] Os componentes que o painel liga e desliga sozinhos (o app do PM2). */
export type Componente = 'benura-roteador' | 'benura-rodizio' | 'benura-robos' | 'benura-rotinas';

export interface Visao {
  agora: string;
  servicos: {
    roteador: Servico<SaudeRoteador>;
    rodizio: Servico<SaudeRodizio>;
    /** [NOVO] só com ROBOS_SERVICO_PROPRIO=true */
    robos?: Servico<SaudeRobos>;
    rotinas: Servico<SaudeRotinas>;
    atualizador?: Servico;
  };
  argus: { tokenRecusado: boolean; cicloUraHaSeg: number | null; respondendo: boolean };
  alertas: Alertas | null;
  automacao?: EstadoAutomacao;
  /** [NOVO] dois PCs (servidor e reserva); null sem a trava configurada */
  doisPcs?: DoisPcs | null;
  /** [NOVO] para onde vão os avisos (log ou webhook do BenHub); sem o endereço */
  notificacoes?: { tipo: 'log' | 'webhook'; destino: 'log' | 'definido' } | null;
}

/** [NOVO] POST /api/notificacoes/testar */
export interface ResultadoTesteAviso { ok: boolean; destino: 'log' | 'webhook'; erro?: string }

/** [NOVO] A trava dos dois PCs (só um age de verdade na Argus) e o outro PC, pela rede. */
export interface DoisPcs {
  trava: {
    ativa: true;
    pc: string;
    minha: boolean;
    dono: string | null;
    por: string | null;
    desde: string | null;
    vale: boolean;
    venceEmSeg: number;
    renovadaHaSeg: number | null;
    ultimaPosse: string | null;
    erro: string | null;
  };
  parceiro: { ativo: false } | {
    ativo: true;
    url: string;
    pc: string | null;
    agindo: boolean | null;
    respondeu: boolean;
    lidoHaSeg: number | null;
    usuariosCopiadosEm: string | null;
    erro: string | null;
  };
}

export interface PontoDoDia { hora: string; livres: number; humanos: number; robos: number | null }
export interface Callback { hora: string; robo: string | null; duracaoSeg: number; conclusao: string | null; detalhes: string[] }
export interface Aviso { hora: string; servico: string; nivel: 'AVISO' | 'ERRO'; texto: string }

export interface Dia {
  dia: string;
  linhaDoTempo: PontoDoDia[];
  callbacks: Callback[];
  avisos: Aviso[];
}

export interface Vendedor {
  ramal: string;
  nome?: string;
  equipe?: string;
  fila?: string;
  promovidoNoDia?: boolean;
  vendaQueDisparou?: number;
  /** [NOVO] Quando subiu para a URA por venda (ISO). */
  promovidoEm?: string;
  /** Total vendido no dia anterior (carga do dia). */
  vendaOntem?: number | null;
  fixo?: boolean;
}

export interface StatusRoteador {
  cargaInicialFeita?: boolean;
  /** [NOVO] Por que a carga do dia não saiu (ex.: o Carrossel mandou um feriado como dia anterior). */
  cargaAdiada?: string | null;
  ultimoMonitoramento?: string | null;
  meta?: number;
  /** Carga do dia: de que dia são as vendas de "ontem" (ex.: "20/10/2026"). */
  carga?: { diaAnterior?: string | null } | null;
  ura?: Vendedor[];
  ativo?: Vendedor[];
}

export interface ClienteDeRisco { mascara: string; callbacks: number; atendeu: number; ultimoDia: string | null; motivos: string[] }

export interface ResultadoEsteira {
  diasColados: string[];
  vendas: number;
  ignoradas: number;
  hoje: string;
  metaDiaria: number;
  diaAnterior: string | null;
  /** [NOVO] trouxe o dia útil anterior: ele vale como "ontem" e a carga do dia foi refeita */
  recarregando?: boolean;
  acimaDaMeta: { nome: string; total: number }[];
  vendeuHoje: { nome: string; total: number }[];
}

export interface RespostaInterruptor extends Interruptor { mudou?: boolean }

/** [NOVO] GET /api/configuracao (só administrador): o que o BenURA leu do .env. Segredos vêm como "definido"/"vazio". */
export interface OpcaoEmUso { nome: string; valor: string; padrao: string; doEnv: boolean }
export interface AvisoDeConfiguracao { nivel: 'fatal' | 'aviso'; texto: string; servicos: string[] }
export interface ConfiguracaoEmUso { lidaEm: string; opcoes: OpcaoEmUso[]; avisos: AvisoDeConfiguracao[] }

/** [NOVO] Cliente do webhook de transferências (GET /api/webhooks/clientes; sem o segredo). */
export interface ClienteWebhook { id: string; nome: string | null; url: string; criadoEm: string; ultimoEnvio?: string | null; ultimoErro?: string | null }

/** [NOVO] Liberados da URA (aba Relatórios): uma pessoa no ranking do dia anterior. */
export interface VendedorLiberados {
  nome: string;
  valor: number;
  pct: number;
  bateu: boolean;
  status: 'bateu' | 'quase' | 'abaixo';
  fixo: { nome: string; obs: string | null } | null;
  diferenca: number;
  semVenda?: boolean;
}

/** [NOVO] O que ficou gravado de um dia da URA (ok: com comunicado; senão, o motivo). */
export interface RegistroLiberados {
  diaUra: string;
  diaVendas: string;
  meta: number;
  fixos: { nome: string; obs: string | null }[];
  geradoEm: string;
  por: string;
  ok: boolean;
  motivo?: string;
  /** [NOVO] gerado, mas com algo a conferir (ex.: o Carrossel mandou todos com R$ 0) */
  aviso?: string;
  origem?: string;
  total?: number;
  ranking?: VendedorLiberados[];
  liberados?: VendedorLiberados[];
  bateram?: string[];
  coroa?: string | null;
  fixosNaUra?: number;
  pelaMeta?: number;
  texto?: string;
  ultimaFalha?: { em: string; motivo: string };
  envios?: { em: string; por: string; ok: boolean; erro: string | null }[];
}

export interface ResumoLiberados {
  dia: string;
  hoje: string;
  registro: RegistroLiberados | null;
  datas: string[];
  config: { meta: number; fixos: string; horario: string; diasOperacao: number[] };
  envioAoGrupo: boolean;
}
