'use strict';
/**
 * Rodízio Ativo ↔ URA + controle dos robôs da URA.
 *
 * Três ciclos independentes, cada um agendado sem sobreposição (app.js):
 *
 *   atualizarGrupos()  ~30 s  lê os grupos da Argus: quem está na URA, no Ativo e quais são os robôs
 *   cicloAtivo()       ~5 s   quem é elegível (meta de ontem, venda hoje ou fixo), atendeu
 *                             no Ativo e ficou livre → URA. [NOVO] Na URA cheia (pedido da
 *                             supervisão), qualquer um que atender no Ativo sobe, sem
 *                             olhar elegíveis; ninguém sobe só por estar no Ativo.
 *                             A regra do ocioso continua valendo.
 *   cicloUra()         ~5 s   lê o status de quem está na URA, decide os robôs e devolve
 *                             ao Ativo quem está ocioso há TEMPO_MIN (ou o movido que ficou
 *                             offline); ~1 s com poucos livres (URA em alerta). O último
 *                             livre espera os robôs em ligação terminarem antes de sair.
 *
 * O webhook de início de atendimento antecipa a informação do status (que é
 * lido por polling) e dispara a avaliação dos robôs na hora.
 *
 * As regras de decisão ficam em domain/rodizio.js; aqui só há coordenação e I/O.
 */

const { Classe, classificarStatus, deveIrParaUra, deveVoltarAoAtivo, motivoDaVolta, livresUteis, reconciliarMovidos, porAntiguidade, bonusDeAntiguidade, planoDosLivres, excessoDeLivres, saidaDaUra } = require('../domain/rodizio');
const { gruposDosRobos } = require('../domain/grupos-robos');
const { GrupoRobos } = require('./grupo-robos');
const { TipoGrupo } = require('../integrations/argus/argus.client');
const { alinharLogin } = require('../integrations/argus/alinhar-login');
const { mapearComLimite } = require('../utils/concorrencia');
const { limitesMin: LIMITES_PAUSA } = require('../config/pausas');
const { JanelaDeIndicadores } = require('../domain/indicadores');
const { FilaDeEventos, EventosRecebidos, EspelhoRobos, estatisticasRemotas, termometroRemoto } = require('./separacao');
const { metodosDosRobos } = require('./rodizio.robos');
const { metodosDaSeparacao } = require('./rodizio.separacao');


/** No máximo uma tentativa de relogar o mesmo ramal nesse intervalo (fora as logo após mover). */
const INTERVALO_ALINHAMENTO_MS = 60_000;

/** Depois de quanto tempo sem webhook avisar (e de quanto em quanto repetir). */
const AVISO_SEM_WEBHOOK_MS = 60 * 60_000;

/** [NOVO] Operador virtual (robô) pelo nome da Argus: "OPER VIRT…" (ex.: "Oper Virtual 7"). */
const ehOperadorVirtual = (nome) => /^oper\s*virt/i.test(String(nome || '').trim());

/**
 * [NOVO] Desde quando o operador está no status, para o painel: o tempoStatus da Argus (o mesmo
 * "Tempo" da tela dela, inclusive para livre); sem ele, o que o rodízio mediu.
 */
function desdeDoStatus(s) {
  const medido = s?.classe === Classe.LIVRE ? s.livreDesde : s?.classe === Classe.OFFLINE ? s.offlineDesde : null;
  const desde = s?.detalhe?.statusDesde ?? medido;
  return desde != null ? new Date(desde).toISOString() : null;
}

/** [NOVO] 150000 → "2:30". */
const formatarMinSeg = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}`;

class RodizioService {
  /**
   * @param {object} deps
   * @param {import('../integrations/argus/argus.client').ArgusClient} deps.client
   * @param {import('./transferencias').Transferencias} deps.transferencias
   * @param {import('./controle-robos').ControleRobos} deps.robos
   * @param {import('./estado-rodizio.repository').EstadoRodizioRepository} deps.repositorio
   * @param {object} deps.cfg - Seção `rodizio` da configuração
   * @param {object} deps.logger
   * @param {import('../integrations/argus/diretorio-operadores.service').DiretorioOperadores} [deps.diretorio]
   *        grupo do Ativo do supervisor, para devolver quem não foi movido pelo rodízio
   * @param {import('./elegiveis-ura').ElegiveisUra} [deps.elegiveis]
   *        quem pode subir do Ativo para a URA (sem: todos)
   * @param {import('./ura-cheia').UraCheia} [deps.uraCheia]
   *        modo "todos na URA" pedido pela supervisão
   * @param {import('./ajuste-robos').AjusteRobos} [deps.ajuste]
   *        robôs por livre que baixam no callback e sobem com a URA passiva (sem: sempre ROBOS_POR_LIVRE)
   * @param {import('./interruptor').Interruptor} [deps.panico] - pânico dos robôs (ROBOS_MODO=panico)
   * @param {import('./termometro-ura').TermometroUra} [deps.termometro] - URA calma, normal ou agressiva (automático)
   * @param {import('./status-ura').StatusUra} [deps.statusDaUra]
   *        [NOVO] status que vale para o pânico: o do termômetro ou o manual do painel.
   *        Calma: com 1 fixo livre, os robôs seguem até ele atender
   * @param {import('./estatisticas-dia').EstatisticasDia} [deps.estatisticas] - relatório do dia (painel)
   * @param {import('./retencao-ativo').RetencaoAtivo} [deps.retencao]
   *        [NOVO] "Alocar Todos no Ativo": ninguém sobe para a URA até "Retomar rodízio da URA"
   * @param {import('./modo-robos').ModoRobos} [deps.modoRobos]
   *        [NOVO] modo dos robôs escolhido no painel (automático, só pânico ou desligados)
   * @param {import('./travas-manuais').TravasManuais} [deps.travas]
   *        [NOVO] quem a supervisão mexeu à mão pelo painel: o rodízio não mexe nele até liberarem
   */
  constructor({
    client, transferencias, robos, repositorio, cfg, logger, diretorio = null, elegiveis = null, uraCheia = null, ajuste = null,
    panico = null, fixos = null, termometro = null, statusDaUra = null, estatisticas = null, retencao = null, travas = null,
    modoRobos = null, contasSupervisores = null, papel = 'tudo', ligacaoRobos = null, robosDeEmergencia = null,
    grupoRobos = null, regraDoFixo = null, tetoDoMapa = null, bloqueioEmLigacao = null,
    fixosPainel = null, fixosDaBase = null,
  }) {
    Object.assign(this, {
      client, transferencias, robos, repositorio, cfg, log: logger, diretorio, elegiveis, uraCheia, ajuste, panico, fixos,
      termometro, statusDaUra, estatisticas, retencao, travas, modoRobos, contasSupervisores, regraDoFixo, tetoDoMapa, bloqueioEmLigacao,
      fixosPainel, fixosDaBase,
    });
    this.grupoRobos = grupoRobos || new GrupoRobos({ arquivo: cfg?.arquivoGrupoRobos ?? null, logger: this.log });
    this.gruposRobosDisponiveis = [];
    /**
     * [NOVO] tudo: pessoas e robôs aqui (ROBOS_SERVICO_PROPRIO=false). pessoas: o benura-rodizio, que manda
     * o retrato da URA ao benura-robos (separacao.js) e nunca comanda robô. robos: o benura-robos, que vê a
     * URA pelo retrato (ou lê sozinho, sem ele) e nunca move pessoas.
     */
    this.papel = papel;
    this.ligacaoRobos = ligacaoRobos;
    /** No de pessoas: os robôs de verdade, só para a rede de segurança (o de robôs sem responder). */
    this.robosDeEmergencia = robosDeEmergencia;
    this.filaParaOutroLado = new FilaDeEventos();
    this.recebidosDoOutroLado = new EventosRecebidos();
    /** No de robôs: quando a regra do ocioso devolve cada um (do retrato) e o último retrato. */
    this.saidas = new Map();
    this.retrato = null;
    this.retratoRecebidoEm = null;
    if (papel === 'pessoas') this.robos = new EspelhoRobos();
    if (papel === 'robos') {
      this.estatisticas = estatisticasRemotas(this.filaParaOutroLado);
      this.termometro = termometroRemoto(this.filaParaOutroLado);
    }
    if (this.robos) this.robos.modoAtual = () => this.modoDosRobos();
    if (this.robos) this.robos.bloquearEmLigacao = () => Boolean(this.bloqueioEmLigacao?.ligado());
    /** Na URA de vez: os fixos (FIXOS_PERMANENTES_URA) e [NOVO] os elegíveis do dia (ELEGIVEIS_PERMANENTES_URA).
     *  A regra do ocioso, o excesso da URA cheia e o "Alocar todos no Ativo" não valem para eles. */
    this.permanentes = new Set();
    /** [NOVO] Quais dos permanentes estão lá por serem elegíveis do dia (e não fixos): para o painel e o log. */
    this.elegiveisPermanentes = new Set();
    /** ramais sem grupo do Ativo identificável (aviso uma vez por ramal) */
    this.semGrupoAvisados = new Set();

    /** ramal → { origemGrupoId, entrouEm, ausentes } — persistido: quem o rodízio colocou na URA */
    this.movidos = {};
    this.gruposAtivos = []; // grupos do Ativo (whitelist) com seus ramais
    this.ramaisUra = new Set(); // humanos na URA (do grupo + movidos)
    this.ramaisRobos = [];
    this.gruposRobosAgora = [];
    /** todos os grupos de robôs, com os ramais (sem o filtro do painel) */
    this.todosGruposRobos = [];
    /** no de robôs: quando ele mesmo releu os grupos, depois de uma mudança pelo painel */
    this.gruposLidosAquiEm = 0;
    /** ramal → { classe, ts, doWebhook } */
    this.statusUra = new Map();
    this.statusAtivo = new Map(); // [NOVO] tela "Operadores online": último status de quem está no Ativo
    /** ramais cuja última leitura de status falhou (para avisar uma vez só) */
    this.ramaisComFalha = new Set();
    /** [NOVO] ramal → { desde, leituras }: leu "não logado" quem estava logado; ainda não confirmado */
    this.offlineSuspeito = new Map();
    /** ramal → { grupoLogado, grupo }: no grupo da URA, mas logado na telefonia em outro grupo */
    this.logadosEmOutroGrupo = new Map();
    /** ramais sendo relogados agora (o status pisca "deslogado": não é para agir) */
    this.alinhandoLogin = new Set();
    /** ramal → quando se tentou relogar pela última vez */
    this.ultimoAlinhamento = new Map();
    /** ramal → desde quando está na lista da URA, mas logado em outro grupo */
    this.foraDoGrupoDesde = new Map();
    /** ramais movidos para a URA cuja telefonia ainda não foi vista no grupo da URA */
    this.aguardandoTroca = new Set();
    /** ramal → quando a telefonia passou para a URA (a carência conta daqui) */
    this.trocouEm = new Map();
    /** Último atendimento de alguém da URA (derivação): mede a URA passiva. */
    this.ultimoAtendimentoUraEm = Date.now();
    /** ramais do Ativo que atenderam uma ligação desde que ficaram online */
    this.atenderamNoAtivo = new Set();
    /** [NOVO] voltaram ao Ativo (ocioso ou excesso da calma): só sobem de novo depois de atender lá */
    this.esperandoAtender = new Set();
    /** ramais com transferência em andamento */
    this.emTransferencia = new Set();
    this.avaliandoRobos = false;
    this.reavaliarRobos = false;
    /** Até quando a supervisão comanda os robôs pelo painel (0 = o BenURA comanda). */
    this.manualAte = 0;
    /** Humanos livres na URA na última decisão dos robôs (null = ainda não decidiu). */
    this.ultimosLivres = null;
    /** Desde quando há mais robôs ligados que o alvo, com gente livre (null = não há). */
    this.excessoDesde = null;
    /** Último livre da URA prestes a sair por ociosidade (robôs param de discar): { ramal, desde } | null. */
    this.ultimoSaindo = null;
    /** Modo pânico: desde quando o BenURA está desligando os robôs (null = não está) e por quê (log e /health). */
    this.panicoDesde = null;
    this.panicoMotivo = null;
    /** Tipo do pânico agora: 'zero' | 'saindo' | 'fixo' (null = não está). */
    this.panicoTipo = null;
    /** 1 fixo livre: { ramal, ultimaEm } da última redução à metade (null = não está reduzindo). */
    this.reducaoFixo = null;
    /** Fixo livre há PANICO_FIXO_OCIOSO_MIN: os robôs seguem até ele atender (avisa uma vez). */
    this.fixoOciosoAvisado = null;
    /** O painel está desligando a automação: não move ninguém nem decide robôs (encerrarRobosParaDesligar). */
    this.desligandoAutomacao = false;
    /** Fotos da URA dos últimos FOTOS_MS (raio-x de cada callback: raio-x-callback.js). */
    this.fotos = [];
    /** [NOVO] Derivações e robôs ligados dos últimos 30 min: a taxa real que dimensiona os robôs (robos-por-taxa.js). */
    this.derivacoesRecentes = [];
    this.amostrasRobos = [];
    /** [NOVO] OPL dos últimos 15 min e TOR da última hora (alertas do painel: domain/indicadores.js) */
    this.indicadores = new JanelaDeIndicadores();
    this.iniciadoEm = Date.now();
    this.ultimoWebhookEm = 0;
    this.ultimoAvisoSemWebhookEm = 0;
  }

  /**
   * Intervalo do ciclo da URA. Com poucos livres (1 a LIVRES_ALERTA), o próximo
   * atendimento pode zerar os livres com os robôs ainda ligados: sem webhook,
   * só a leitura percebe isso, então ela acelera até a situação passar.
   */
  intervaloUraMs() {
    const emAlerta = this.ultimosLivres > 0 && this.ultimosLivres <= this.cfg.livresAlerta;
    return emAlerta ? Math.min(this.cfg.pollUraAlertaMs, this.cfg.pollUraMs) : this.cfg.pollUraMs;
  }

  /** Qualquer webhook da Argus que chegou (prova de que estão configurados). */
  registrarWebhookRecebido() {
    this.ultimoWebhookEm = Date.now();
  }

  /** Sem o webhook tipo 1, desligar os robôs depende só da leitura: avisa (no máximo 1×/hora). */
  avisarSeSemWebhook(agora = Date.now()) {
    if (this.papel === 'robos') return; // [NOVO] o webhook chega no de pessoas, e o aviso é de lá
    const semWebhookHa = agora - Math.max(this.ultimoWebhookEm, this.iniciadoEm);
    if (semWebhookHa < AVISO_SEM_WEBHOOK_MS || agora - this.ultimoAvisoSemWebhookEm < AVISO_SEM_WEBHOOK_MS) return;
    if (!this.robos.situacao(this.ramaisRobos.length).ligados) return; // sem robô ligado, não há risco
    this.ultimoAvisoSemWebhookEm = agora;
    this.log.aviso(`Nenhum webhook da Argus em ${Math.round(semWebhookHa / 60_000)} min. Sem o webhook de início de atendimento `
      + `(tipo 1 → POST /webhook?token=…), os robôs podem levar até ${this.cfg.pollUraMs / 1000} s para desligar quando o último livre atende.`);
  }

  inicializar() {
    this.movidos = this.repositorio.carregar();
    this.uraCheia?.carregar();
    this.ajuste?.carregar();
    this.panico?.carregar();
    this.regraDoFixo?.carregar();
    this.tetoDoMapa?.carregar();
    this.bloqueioEmLigacao?.carregar();
    this.statusDaUra?.carregar();
    this.retencao?.carregar();
    this.travas?.carregar();
    this.modoRobos?.carregar();
    this.grupoRobos?.carregar();
    this.estatisticas?.carregar();
    return this;
  }

  salvar() {
    return this.repositorio.salvar(this.movidos);
  }

  // ───────────────────────────── Grupos ─────────────────────────────

  async atualizarGrupos() {
    // [NOVO] No de robôs, os grupos vêm no retrato do de pessoas: aqui só a leitura dos robôs (é dele).
    if (this.papel === 'robos' && this.retratoFresco()) return this.sincronizarRobos();
    const grupos = await this.client.listarGrupos();
    const ura = grupos.find((g) => g.idGrupoUsuario === this.cfg.grupoUraId);
    if (!ura) {
      this.log.aviso('Grupo da URA não veio em /listargrupos; mantendo a visão anterior.');
      return;
    }

    this.grupoUraDesc = ura.grupoUsuarioDesc ?? null;
    const naUra = new Set((ura.ramaisOperadores || []).map(String));
    this.esquecerMovidosForaDaUra(naUra);
    this.ramaisUra = new Set([...naUra, ...Object.keys(this.movidos)]);

    this.aplicarGruposDeRobos(this.gruposDeRobosEm(grupos));

    this.gruposAtivos = grupos.filter((g) => g.idTipoGrupo === TipoGrupo.OPERACIONAL
      && g.idGrupoUsuario !== this.cfg.grupoUraId
      && this.cfg.gruposAtivosIds.includes(g.idGrupoUsuario));

    this.log.debug(`Grupos: URA=${this.ramaisUra.size} robôs=${this.ramaisRobos.length} ativos=${this.gruposAtivos.length}`);
    await this.atualizarPermanentes();
    await this.sincronizarRobos();
  }

  /** Os grupos de robôs (URA PORT…) na lista da Argus, com os ramais de cada um. */
  gruposDeRobosEm(grupos) {
    return gruposDosRobos(grupos, { ids: this.cfg.gruposRobosIds, nomes: this.cfg.gruposRobosNomes });
  }

  /**
   * O grupo de robôs escolhido no painel (null = todos). Quem guarda é o serviço dos robôs: o de pessoas
   * segue o que ele responde, e só usa o arquivo (lido ao iniciar) até a primeira resposta.
   */
  filtroDeRobos() {
    const remoto = this.papel === 'pessoas' ? this.resumoDosRobosRemoto?.grupoRobos : null;
    return (remoto ?? this.grupoRobos)?.grupoId ?? null;
  }

  /** Guarda todos os grupos de robôs e separa os que valem agora, pelo filtro do painel. */
  aplicarGruposDeRobos(todos) {
    this.todosGruposRobos = todos;
    this.gruposRobosDisponiveis = todos.map((g) => ({ id: g.id, nome: g.nome, robos: g.ramais.length }));

    const filtro = this.filtroDeRobos();
    const escolhidos = filtro != null ? todos.filter((g) => g.id === filtro) : todos;
    const sumiu = filtro != null && !escolhidos.length ? filtro : null;
    if (sumiu != null && sumiu !== this.filtroSumido) {
      this.log.aviso(`Grupo de robôs selecionado (${filtro}) não encontrado entre os grupos de robôs; usando todos.`);
    }
    this.filtroSumido = sumiu;
    const robosAtivos = sumiu != null ? todos : escolhidos;
    this.ramaisRobos = robosAtivos.flatMap((g) => g.ramais).map(String);

    const novosGrupos = robosAtivos.map((g) => ({ id: g.id, nome: g.nome, robos: g.ramais.length }));
    const chave = (lista) => (lista || []).map((g) => `${g.id}:${g.nome}`).sort().join('|');
    const mudou = chave(this.gruposRobosAgora) !== chave(novosGrupos);
    this.gruposRobosAgora = novosGrupos;
    if (mudou && novosGrupos.length) {
      this.log.info(`robôs agora em: ${novosGrupos.map((g) => `${g.nome} (${g.robos})`).join(', ')}`);
    }
  }

  /**
   * Relê os grupos depois de uma mudança pelo painel. No de robôs os grupos vêm no retrato do de pessoas, que
   * pode levar até um ciclo para ver a mudança: lê direto da Argus e fica com esta leitura por um tempo.
   */
  async relerGruposDosRobos() {
    if (this.papel !== 'robos') return this.atualizarGrupos();
    this.aplicarGruposDeRobos(this.gruposDeRobosEm(await this.client.listarGrupos()));
    this.gruposLidosAquiEm = Date.now();
    return undefined;
  }

  /**
   * [NOVO] Define o filtro de grupo dos robôs (null para todos/automático, ou id numérico).
   *
   * @param {number|string|null} grupoId
   * @param {string|null} [por]
   * @returns {Promise<{ mudou: boolean, grupoId: number|null, resumo: object }>}
   */
  async definirGrupoRobos(grupoId, por = null) {
    if (!this.grupoRobos) throw new Error('seleção de grupo de robôs indisponível');
    const antes = this.grupoRobos.grupoId;
    const { mudou, grupoId: novo } = this.grupoRobos.definir(grupoId, por);
    if (mudou) {
      const descAntes = antes ? `grupo ${antes}` : 'todos (automático)';
      const descNovo = novo ? `grupo ${novo}` : 'todos (automático)';
      this.log.aviso(`Robôs: filtro de grupo ${descAntes} → ${descNovo} pelo painel${por ? ` (${por})` : ''}.`);
      await this.relerGruposDosRobos();
      if (this.ramaisRobos.length) await this.robos.sincronizar(this.ramaisRobos);
      this.avaliarRobos?.().catch?.((e) => this.log.erro(`Falha ao avaliar robôs após mudar grupo: ${e.message}`));
    }
    return { mudou, grupoId: this.grupoRobos.grupoId, resumo: this.grupoRobos.resumo() };
  }

  /**
   * [NOVO] Transfere robôs de um grupo para outro na Argus.
   *
   * @param {object} params
   * @param {number|string} [params.grupoOrigemId]
   * @param {number|string} params.grupoDestinoId
   * @param {string[]} [params.ramais]
   * @param {string} [params.por]
   * @returns {Promise<{ ok: boolean, transferidos: number, total: number, erros: Array<{ ramal: string, erro: string }>, grupoDestinoId: number }>}
   */
  async transferirRobosDeGrupo({ grupoOrigemId = null, grupoDestinoId, ramais = null, por = null }) {
    const destinoId = Number(grupoDestinoId);
    if (!Number.isInteger(destinoId) || destinoId <= 0) {
      throw new Error('grupoDestinoId inválido');
    }
    const origemId = grupoOrigemId != null && grupoOrigemId !== '' ? Number(grupoOrigemId) : null;
    if (origemId != null && origemId === destinoId) {
      throw new Error('Grupo de destino deve ser diferente do grupo de origem');
    }

    const grupos = await this.client.listarGrupos();
    const destino = grupos.find((g) => Number(g.idGrupoUsuario ?? g.id) === destinoId);
    if (!destino) {
      throw new Error(`Grupo de destino (${destinoId}) não encontrado na Argus`);
    }

    const origem = origemId != null ? grupos.find((g) => Number(g.idGrupoUsuario ?? g.id) === origemId) : null;
    if (origemId != null && !origem) {
      throw new Error(`Grupo de origem (${origemId}) não encontrado na Argus`);
    }

    let ramaisParaMover = [];
    if (Array.isArray(ramais) && ramais.length) {
      ramaisParaMover = ramais.map(String);
    } else if (origem) {
      ramaisParaMover = (origem.ramaisOperadores ?? origem.ramais ?? []).map(String);
    } else {
      ramaisParaMover = [...this.ramaisRobos].map(String);
    }

    if (!ramaisParaMover.length) {
      throw new Error('Nenhum robô encontrado no grupo de origem para transferir');
    }

    const movidos = [];
    const erros = [];
    for (const ramal of ramaisParaMover) {
      if (this.cfg.dryRun) {
        this.log.info(`[DRY_RUN] Transferiria robô ${ramal} → grupo ${destinoId}`);
        movidos.push(ramal);
        continue;
      }
      try {
        await this.client.transferirOperador(ramal, destinoId);
        movidos.push(ramal);
      } catch (e) {
        erros.push({ ramal, erro: e.message });
      }
    }

    const nomeOrigem = origem?.descricao || origem?.nome || (origemId ? `grupo ${origemId}` : 'origem');
    const nomeDestino = destino?.descricao || destino?.nome || `grupo ${destinoId}`;
    this.log.aviso(`Robôs: ${movidos.length}/${ramaisParaMover.length} transferido(s) de ${nomeOrigem} para ${nomeDestino}${por ? ` por ${por}` : ''}${erros.length ? ` (${erros.length} erro(s))` : ''}.`);

    // Se o grupo de origem era o grupo selecionado manualmente, migra a seleção para o destino
    if (this.grupoRobos && this.grupoRobos.grupoId === origemId && movidos.length > 0) {
      this.grupoRobos.definir(destinoId, por);
    }

    await this.relerGruposDosRobos();
    if (this.ramaisRobos.length) await this.robos.sincronizar(this.ramaisRobos);

    return {
      ok: erros.length === 0,
      transferidos: movidos.length,
      total: ramaisParaMover.length,
      erros,
      grupoDestinoId: destinoId,
    };
  }

  /**
   * Relê os fixos (a equipe pode mudar na Argus; se a Argus não responder, mantém a última lista) e
   * [NOVO] soma os elegíveis do dia (lista do roteador), que também ficam na URA de vez.
   */
  async atualizarPermanentes() {
    const comElegiveis = Boolean(this.regraDoFixoLigada() && this.elegiveis?.ramaisDoDia);
    const noRodizio = this.travas?.ramaisNoRodizio() ?? new Set();
    if (!this.fixos && !comElegiveis && !this.permanentes.size && !noRodizio.size) return;
    let fixos = this.fixosUra ?? new Set();
    if (this.fixos) {
      try {
        fixos = new Set([...(await this.fixos())].map(String));
      } catch (e) {
        this.log.debug(`Fixos indisponíveis agora: ${e.message}`);
      }
    }
    this.fixosUra = fixos;
    let doDia = new Set();
    if (comElegiveis) {
      await this.elegiveis.atualizar();
      doDia = new Set([...this.elegiveis.ramaisDoDia()].map(String).filter((r) => !fixos.has(r)));
    }
    // [NOVO] Mexido à mão "no rodízio" hoje: segue o rodízio como os demais, mesmo sendo fixo.
    const novos = new Set([...fixos, ...doDia].filter((r) => !noRodizio.has(r)));
    const mudou = novos.size !== this.permanentes.size || [...novos].some((r) => !this.permanentes.has(r));
    this.permanentes = novos;
    this.elegiveisPermanentes = doDia;
    if (!mudou) return;
    this.log.info(comElegiveis
      ? `Na URA de vez (sem a regra do ocioso): ${fixos.size} fixo(s) + ${doDia.size} elegível(is) do dia`
        + `${novos.size ? ` (${[...novos].join(', ')})` : ''}.`
      : `Fixos na URA de vez (sem a regra do ocioso): ${novos.size}${novos.size ? ` (${[...novos].join(', ')})` : ''}.`);
  }

  /** [NOVO] Por que fica na URA de vez: 'fixo', 'elegível do dia' ou null. */
  motivoPermanente(ramal) {
    if (!this.permanentes.has(String(ramal))) return null;
    return this.elegiveisPermanentes?.has(String(ramal)) ? 'elegível do dia' : 'fixo';
  }

  /** Quem saiu da URA por fora do rodízio (ex.: movido à mão) é esquecido, após carência. */
  esquecerMovidosForaDaUra(naUra) {
    const { movidos, esquecidos } = reconciliarMovidos(this.movidos, naUra, Date.now());
    this.movidos = movidos;
    if (!esquecidos.length) return;

    this.log.info(`Saíram da URA por fora do rodízio: ${esquecidos.join(', ')}.`);
    this.salvar();
  }

  // ───────────────────────────── Ativo → URA ─────────────────────────────

  async cicloAtivo() {
    if (this.desligandoAutomacao) return;
    // "Alocar Todos no Ativo": ninguém sobe até "Retomar rodízio da URA".
    if (!this.retencao?.ativa) await this.subirDoAtivo();
    await this.lerQuadroDoAtivo();
  }

  async subirDoAtivo() {
    const cheia = this.emUraCheia();
    if (!cheia) await this.elegiveis?.atualizar();
    await this.atualizarDiretorio(); // [NOVO] contas de supervisores (cache; Argus fora: segue sem)
    // [NOVO] Na URA cheia, qualquer um que atender no Ativo sobe (sem olhar elegíveis). Ninguém
    // sobe só por estar no Ativo: quem voltou por ocioso ou foi tirado à mão fica lá até atender.
    const alvos = porAntiguidade(this.operadoresDoAtivo().filter(({ ramal }) => cheia || this.podeIrParaUra(ramal)), (a) => a.ramal);
    // [NOVO] URA calma com URA cheia: ninguém sobe sozinho; depois de ler todos, sobem os mais antigos que faltam.
    const comLimite = this.emUraCheiaComLimite();
    const lidos = await mapearComLimite(alvos, this.cfg.concorrencia, (alvo) => this.verificarOperadorDoAtivo(alvo, { subir: !comLimite }));
    if (comLimite) await this.completarLivresDaUraCheia(lidos.filter(Boolean));
  }

  // ───────────────────────────── [NOVO] URA calma com URA cheia: de 4 a 6 livres ─────────────────────────────

  /** Status calma E URA cheia ligada, com a regra dos livres ligada (URA_CHEIA_LIMITAR_LIVRES). */
  emUraCheiaComLimite(agora = Date.now()) {
    return Boolean(this.cfg.cheiaLimitarLivres) && this.emUraCheia(agora) && this.statusAtualDaUra() === 'calma' && !this.semSaidaDaUra(agora);
  }

  /** Livres na URA (fixos inclusive) mais quem já subiu e está a caminho. */
  livresContadosNaUraCheia(saindo = []) {
    const fora = new Set(saindo.map(String));
    return [...this.ramaisUra].filter((r) => !fora.has(r) && (this.statusUra.get(r)?.classe === Classe.LIVRE || this.aguardandoTroca.has(r))).length;
  }

  /**
   * Abaixo de URA_CHEIA_LIVRES_MIN, sobem os mais antigos (ramal menor) livres no Ativo,
   * menos quem voltou e ainda não atendeu lá.
   * @param {{ ramal: string, grupo: number, classe: string }[]} lidos - livres no Ativo deste ciclo
   */
  async completarLivresDaUraCheia(lidos) {
    const contados = this.livresContadosNaUraCheia();
    const { subir } = planoDosLivres({ contados, min: this.cfg.cheiaLivresMin, max: this.cfg.cheiaLivresMax });
    if (!subir) return;
    const fila = porAntiguidade(lidos.filter((l) => l.classe === Classe.LIVRE && !this.esperandoAtender.has(l.ramal)), (l) => l.ramal);
    const escolhidos = fila.slice(0, subir);
    if (!escolhidos.length) return;
    this.log.info(`URA cheia com ${contados} livre(s) (mín. ${this.cfg.cheiaLivresMin}): sobem os mais antigos ${escolhidos.map((l) => l.ramal).join(', ')}.`);
    for (const { ramal, grupo } of escolhidos) await this.moverParaUra(ramal, grupo);
  }

  /**
   * Acima de URA_CHEIA_LIVRES_MAX, voltam ao Ativo os livres há mais tempo (fixos, travados à mão,
   * em transferência e na carência ficam). @param {string[]} saindo - os que já saem pelo ocioso agora
   */
  async devolverExcessoDaUraCheia(saindo) {
    const contados = this.livresContadosNaUraCheia(saindo);
    const { devolver } = planoDosLivres({ contados, min: this.cfg.cheiaLivresMin, max: this.cfg.cheiaLivresMax });
    if (!devolver) return;
    const fora = new Set(saindo.map(String));
    const candidatos = [...this.ramaisUra]
      .filter((r) => !fora.has(r) && !this.permanentes.has(r) && this.travadoEm(r) !== 'ura' && !this.emTransferencia.has(r))
      .map((r) => ({ ramal: r, info: this.statusUra.get(r) }))
      .filter(({ info }) => info?.classe === Classe.LIVRE && !info.emCarencia && info.livreDesde != null)
      .map(({ ramal, info }) => ({ ramal, livreDesde: info.livreDesde }));
    const motivo = `URA cheia com ${contados} livres (máx. ${this.cfg.cheiaLivresMax})`;
    for (const ramal of excessoDeLivres(candidatos, devolver)) {
      const r = await this.moverParaAtivo(ramal, motivo);
      if (r.ok) this.esperandoAtender.add(ramal);
    }
  }

  resumoDosLivresDaUraCheia() {
    return {
      ativa: this.emUraCheiaComLimite(),
      min: this.cfg.cheiaLivresMin ?? null,
      max: this.cfg.cheiaLivresMax ?? null,
      contados: this.livresContadosNaUraCheia(),
      esperandoAtender: [...this.esperandoAtender],
    };
  }

  async atualizarDiretorio() {
    try {
      await this.diretorio?.atualizar();
    } catch (e) {
      this.log.debug(`Diretório indisponível: ${e.message}`);
    }
  }

  /** Quem está no Ativo e não está sendo mexido agora. */
  operadoresDoAtivo() {
    return this.gruposAtivos.flatMap((g) => (g.ramaisOperadores || [])
      .map((ramal) => ({ ramal: String(ramal), grupo: g.idGrupoUsuario })))
      .filter(({ ramal }) => !this.movidos[ramal] && !this.ramaisUra.has(ramal) && !this.emTransferencia.has(ramal)
        && !this.alinhandoLogin.has(ramal) && this.travadoEm(ramal) !== 'ativo' && !this.ehContaDeSupervisor(ramal));
  }

  /** Só quem é elegível (meta de ontem, venda hoje ou fixo) sobe; os demais nem são lidos. */
  podeIrParaUra(ramal) {
    return !this.elegiveis || this.elegiveis.permite(ramal) || Boolean(this.travas?.noRodizio(ramal))
      || Boolean(this.fixosUra?.has(String(ramal))); // [NOVO] virou fixo pelo painel depois da carga do dia
  }

  /**
   * Lê quem está no Ativo; sobe quem atendeu lá e ficou livre. [NOVO] Com `subir: false` (URA
   * calma com URA cheia), só lê: devolve o livre para o completarLivresDaUraCheia escolher.
   * @returns {Promise<{ ramal: string, grupo: number, classe: string }|undefined>}
   */
  async verificarOperadorDoAtivo({ ramal, grupo }, { subir = true } = {}) {
    const { classe, status } = await this.lerStatus(ramal);
    if (classe === Classe.ERRO) return undefined;
    this.guardarStatusDoAtivo(ramal, classe, status);
    if (classe === Classe.OFFLINE) {
      this.atenderamNoAtivo.delete(ramal);
      return undefined;
    }
    // A lista de grupos pode estar desatualizada: só age se o status confirma o grupo.
    if (String(status.idGrupo) !== String(grupo)) return undefined;

    if (classe === Classe.ATENDIMENTO) {
      this.atenderamNoAtivo.add(ramal);
      this.esperandoAtender?.delete(ramal);
      return undefined;
    }
    // [NOVO] Quem fica na URA de vez (fixo ou elegível do dia) sobe assim que estiver livre no Ativo,
    // sem precisar atender lá antes, e também na URA cheia com limite.
    if (classe === Classe.LIVRE && this.permanentes.has(String(ramal))) {
      await this.moverParaUra(ramal, grupo);
      return undefined;
    }
    if (!subir) return classe === Classe.LIVRE ? { ramal, grupo, classe } : undefined;
    if (deveIrParaUra(classe, this.atenderamNoAtivo.has(ramal))) await this.moverParaUra(ramal, grupo);
    return undefined;
  }

  // ───────────────────── [NOVO] Tela "Operadores online" (como a da Argus) ─────────────────────

  guardarStatusDoAtivo(ramal, classe, status, agora = Date.now()) {
    this.statusAtivo ??= new Map();
    this.statusAtivo.set(String(ramal), { classe, ts: agora, detalhe: status ? this.detalheDoStatus(status, agora) : null });
  }

  /** Relê já o status de alguém do Ativo (depois de uma ação do painel). */
  async atualizarStatusDoAtivo(ramal) {
    const { classe, status } = await this.lerStatus(ramal);
    if (classe !== Classe.ERRO) this.guardarStatusDoAtivo(ramal, classe, status);
  }

  /**
   * O ciclo do Ativo só lê os elegíveis; para a tela, lê também os outros, no máximo a cada
   * QUADRO_OPERADORES_MS (0 = desligado). Quem já foi lido neste intervalo não é lido de novo.
   */
  async lerQuadroDoAtivo(agora = Date.now()) {
    const intervalo = this.cfg.quadroOperadoresMs;
    if (!intervalo || this.papel === 'robos') return;
    const robos = new Set(this.ramaisRobos.map(String));
    const noAtivo = new Set(this.gruposAtivos.flatMap((g) => (g.ramaisOperadores || []).map(String))
      .filter((r) => !robos.has(r) && !this.ramaisUra.has(r)));
    this.statusAtivo ??= new Map();
    for (const r of this.statusAtivo.keys()) if (!noAtivo.has(r) && !(this.ramaisUra.has(r) && !this.statusUra.get(r)?.detalhe)) this.statusAtivo.delete(r);
    const vencidos = [...noAtivo].filter((r) => agora - (this.statusAtivo.get(r)?.ts ?? -Infinity) >= intervalo);
    await mapearComLimite(vencidos, this.cfg.concorrencia, (ramal) => this.atualizarStatusDoAtivo(ramal));
  }

  /**
   * Quem está logado na URA e nos grupos do Ativo, com o status e o tempo nele (a tela "Operadores
   * online" da Argus, sem o Digital nem as contas de teste). Só dados do operador.
   */
  operadoresOnline() {
    const robos = new Set(this.ramaisRobos.map(String));
    const linha = (ramal, s, local, grupo) => {
      if (!s || s.classe === Classe.OFFLINE || s.classe === Classe.ERRO) return null;
      const d = s.detalhe || {};
      if (robos.has(ramal) || ehOperadorVirtual(d.nome) || this.foraDoQuadro(d.nome, grupo)) return null;
      return {
        ramal, nome: d.nome ?? null, grupo: grupo ?? null, local, classe: s.classe,
        estado: s.classe === Classe.OUTRO && d.pausa ? d.pausa : d.descricao ?? null,
        pausa: s.classe === Classe.OUTRO ? d.pausa ?? null : null,
        desde: desdeDoStatus(s), origem: d.origem ?? null,
        // para o menu de ações (mover, pausar…), como na aba Painel ARGUS
        travado: this.travadoEm(ramal), noRodizio: Boolean(this.travas?.noRodizio(ramal)),
        fixo: this.motivoPermanente(ramal) === 'fixo', fixoPainel: this.fixoPeloPainel(ramal),
      };
    };
    // Quem acabou de subir ainda não foi lido na URA: vale o último status dele no Ativo.
    const statusNaUra = (r) => {
      const s = this.statusUra.get(r);
      return s?.detalhe ? s : this.statusAtivo?.get(r) ?? s;
    };
    const ura = [...this.ramaisUra].map((r) => linha(r, statusNaUra(r), 'ura', this.grupoUraDesc ?? 'RECEPTIVO - URA'));
    const ativo = this.gruposAtivos.flatMap((g) => (g.ramaisOperadores || []).map(String)
      .filter((r) => !this.ramaisUra.has(r))
      .map((r) => linha(r, this.statusAtivo?.get(r), 'ativo', g.grupoUsuarioDesc)));
    return [...ura, ...ativo].filter(Boolean);
  }

  /** Quem a Argus disse "não logado", na URA e no Ativo (sem robôs, Digital nem contas de teste). */
  operadoresDeslogados() {
    const robos = new Set(this.ramaisRobos.map(String));
    const linha = (ramal, s, local, grupo) => {
      if (s?.classe !== Classe.OFFLINE || robos.has(ramal)) return null;
      const nome = this.nomeNoDiretorio(ramal) ?? s.detalhe?.nome ?? null;
      if (ehOperadorVirtual(nome) || this.foraDoQuadro(nome, grupo)) return null;
      return { ramal, nome, grupo: grupo ?? null, local, travado: this.travadoEm(ramal), noRodizio: Boolean(this.travas?.noRodizio(ramal)),
        fixo: this.motivoPermanente(ramal) === 'fixo', fixoPainel: this.fixoPeloPainel(ramal) };
    };
    const ura = [...this.ramaisUra].map((r) => linha(r, this.statusUra.get(r), 'ura', this.grupoUraDesc ?? 'RECEPTIVO - URA'));
    const ativo = this.gruposAtivos.flatMap((g) => (g.ramaisOperadores || []).map(String)
      .filter((r) => !this.ramaisUra.has(r))
      .map((r) => linha(r, this.statusAtivo?.get(r), 'ativo', g.grupoUsuarioDesc)));
    return [...ura, ...ativo].filter(Boolean);
  }

  /** Digital, "sem supervisor" e contas de teste não entram no Painel ARGUS. */
  foraDoQuadro(nome, grupo) {
    return (this.cfg.quadroExcluirNomes ?? /\bteste\b/i).test(nome || '') || (this.cfg.quadroExcluirGrupos ?? /digital|sem supervisor/i).test(grupo || '');
  }

  /** @returns {string|null} null também com o diretório ainda não carregado */
  nomeNoDiretorio(ramal) {
    try {
      return this.diretorio?.operadorPorRamal?.(ramal)?.nome || null;
    } catch {
      return null;
    }
  }

  /** @returns {Promise<boolean>} true se transferiu (ou simulou, em DRY_RUN) */
  async moverParaUra(ramal, grupoOrigem) {
    const ok = await this.comTrava(ramal, () => this.transferencias.transferir(ramal, this.cfg.grupoUraId));
    if (!ok) return false;
    // Em DRY_RUN ninguém foi movido de verdade: contá-lo como livre na URA inflaria o alvo de robôs.
    if (this.cfg.dryRun) {
      this.atenderamNoAtivo.delete(ramal);
      return true;
    }

    this.movidos[ramal] = { origemGrupoId: grupoOrigem, entrouEm: Date.now() };
    this.ramaisUra.add(ramal);
    this.aguardandoTroca.add(ramal);
    // Ainda não conta como livre: a discadora só troca a telefonia de grupo depois
    // (quando a pessoa fica livre, com atraso). A próxima leitura diz se já trocou.
    this.statusUra.set(ramal, { classe: Classe.OUTRO, ts: Date.now() });
    this.atenderamNoAtivo.delete(ramal);
    this.salvar();
    this.log.info(`ATIVO→URA ramal=${ramal} origem=${grupoOrigem}`);
    return true;
  }

  // ───────────────────────────── URA ─────────────────────────────

  async cicloUra() {
    if (this.desligandoAutomacao) return;
    if (this.papel === 'robos') return this.cicloDosRobos(); // [NOVO] não move ninguém
    const ramais = [...this.ramaisUra];
    // 1. Status de todos  2. Quem volta (e se é o último livre)  3. Robôs (é o que evita fila)  4. Devoluções
    await mapearComLimite(ramais, this.cfg.concorrencia, (ramal) => this.atualizarStatusUra(ramal));
    const agora = Date.now();
    // A regra do ocioso vale sempre, sem exceção: quem passou do TEMPO_MIN sai.
    // [NOVO] Saem do ramal maior para o menor (o de mais tempo de casa sai por último).
    const ociosos = porAntiguidade(ramais.filter((ramal) => this.deveDevolver(ramal, agora))).reverse();
    // [NOVO] No de pessoas, o último livre saindo e a URA passiva são do de robôs; avaliar = mandar o retrato.
    const comRobos = this.papel !== 'pessoas' && this.modoDosRobos() === 'automatico';
    if (comRobos) this.prepararSaidaDoUltimoLivre(ramais, agora);
    await this.avaliarRobos();
    this.registrarFoto(Date.now());
    this.amostrarDia(Date.now());
    if (comRobos) this.verificarPassividade(agora);

    this.avisarSeSemWebhook();
    await mapearComLimite(ociosos, this.cfg.concorrencia, (ramal) => this.devolverAoAtivo(ramal));
    // [NOVO] URA calma com URA cheia: mais de URA_CHEIA_LIVRES_MAX livres, o excesso volta ao Ativo.
    if (this.emUraCheiaComLimite()) await this.devolverExcessoDaUraCheia(ociosos);
  }

  async atualizarStatusUra(ramal) {
    if (this.alinhandoLogin.has(ramal)) return; // relogando: o "deslogado" de agora é passageiro
    const lido = await this.lerStatus(ramal);
    if (lido.classe === Classe.ERRO) return; // mantém o último status; a validade dele decide os robôs
    if (this.offlineAindaSuspeito(ramal, lido.classe)) return;
    // Na lista da URA, mas a telefonia ainda em outro grupo: não recebe derivação,
    // então não conta como livre (nem liga robô para ela) até a troca acontecer.
    const preso = this.conferirGrupoLogado(ramal, lido.classe, lido.status);
    const classe = preso ? Classe.OUTRO : lido.classe;

    // Um "livre" lido logo depois do webhook de atendimento é atraso do polling: ignora.
    const anterior = this.statusUra.get(ramal);
    const dentroDaCarencia = anterior?.doWebhook && Date.now() - anterior.ts < this.cfg.carenciaWebhookMs;
    if (classe === Classe.LIVRE && dentroDaCarencia) return;

    // [NOVO] Tempo ocioso pelo tempoStatus da Argus (o "Tempo" da tela dela): uma leitura que pisca
    // não zera, e atender zera porque o status da Argus muda. Sem ele, desde a primeira leitura livre.
    const agora = Date.now();
    const detalhe = lido.status ? this.detalheDoStatus(lido.status, agora) : null;
    const daArgus = detalhe?.statusDesde ?? null;
    const livreDesde = classe === Classe.LIVRE ? (daArgus ?? anterior?.livreDesde ?? agora) : undefined;
    // [NOVO] Preso no grupo antigo, mas livre na telefonia: não conta para os robôs, e o tempo ocioso corre igual.
    const presoLivreDesde = preso && lido.classe === Classe.LIVRE ? (daArgus ?? anterior?.presoLivreDesde ?? agora) : undefined;
    const offlineDesde = classe === Classe.OFFLINE ? (anterior?.offlineDesde ?? agora) : undefined;
    const emCarencia = agora - (this.trocouEm.get(ramal) ?? -Infinity) < (this.cfg.carenciaTrocaMs ?? 0);
    if (classe === Classe.ATENDIMENTO && anterior?.classe !== Classe.ATENDIMENTO) {
      this.registrarDerivacao(agora, anterior?.livreDesde != null ? agora - anterior.livreDesde : null, ramal);
    }
    this.statusUra.set(ramal, { classe, ts: agora, livreDesde, presoLivreDesde, offlineDesde, emCarencia, detalhe });
  }

  /**
   * [NOVO] A Argus às vezes responde "não logado" (HTTP 500) para quem está livre, por um instante
   * (16/11: o número de livres pulava 1→2→1 a cada leitura e uma leitura com 0 derrubou os robôs).
   * Quem estava logado só vira offline depois de 2 leituras seguidas, com OFFLINE_CONFIRMAR_MS entre
   * a primeira e a última. Até lá vale o último status (com o horário renovado, para os robôs não
   * acharem que perderam a visão da URA). Quem já estava offline, ou é visto pela primeira vez, não espera.
   * @returns {boolean} true se a leitura "não logado" ainda não vale
   */
  offlineAindaSuspeito(ramal, classe) {
    const suspeita = this.offlineSuspeito.get(ramal);
    if (classe !== Classe.OFFLINE) {
      if (suspeita) {
        this.offlineSuspeito.delete(ramal);
        this.log.info(`Ramal ${ramal}: a Argus voltou a mostrar o status; o "não logado" de antes foi só uma leitura.`);
      }
      return false;
    }
    const anterior = this.statusUra.get(ramal);
    const confirmarMs = this.cfg.offlineConfirmarMs ?? 0;
    if (!confirmarMs || !anterior || anterior.classe === Classe.OFFLINE) {
      this.offlineSuspeito.delete(ramal);
      return false;
    }
    const agora = Date.now();
    if (!suspeita) {
      this.offlineSuspeito.set(ramal, { desde: agora, leituras: 1 });
      this.log.aviso(`Ramal ${ramal}: a Argus disse "não logado", mas ele estava ${anterior.classe}. Confirmando antes de tirar da conta dos robôs.`);
    } else {
      suspeita.leituras += 1;
      if (suspeita.leituras >= 2 && agora - suspeita.desde >= confirmarMs) {
        this.offlineSuspeito.delete(ramal);
        this.log.info(`Ramal ${ramal}: offline confirmado (${suspeita.leituras} leituras "não logado" em ${Math.round((agora - suspeita.desde) / 1000)} s).`);
        return false;
      }
    }
    this.statusUra.set(ramal, { ...anterior, ts: agora });
    return true;
  }

  /**
   * O que guardar do statusoperador (só dados do operador). [NOVO] pausa e
   * statusDesde: o tipo da pausa (descricaoPausa) e desde quando está no status
   * (agora − tempoStatus, em ms), para o painel do receptivo.
   */
  detalheDoStatus(status, agora) {
    const tempoStatus = Number(status.tempoStatus);
    return {
      grupo: status.idGrupo ?? null,
      origem: status.origemDerivacao ?? null,
      nome: status.nome ?? null,
      descricao: status.descricaoStatus ?? null,
      pausa: status.descricaoPausa ? String(status.descricaoPausa).trim() : null,
      statusDesde: Number.isFinite(tempoStatus) && tempoStatus >= 0 ? agora - tempoStatus : null,
    };
  }

  /**
   * O statusoperador traz o grupo em que a pessoa está LOGADA na telefonia
   * (doc 4.14). Mover de grupo (pelo painel ou pela API) muda a lista na hora,
   * mas a discadora só troca a telefonia quando a pessoa fica livre, e com
   * atraso. Enquanto isso a derivação dos robôs não chega nela.
   *
   * Quem continua em outro grupo depois de ALINHAR_LOGIN_APOS_MS ficou preso
   * (no preditivo, emendando ligação): avisa (uma vez; o /health lista) e, se
   * estiver livre, reloga na URA.
   * @returns {boolean} true se está na lista da URA, mas logado em outro grupo
   */
  conferirGrupoLogado(ramal, classe, status, agora = Date.now()) {
    const logado = Boolean(status) && classe !== Classe.OFFLINE && status.idGrupo != null;
    const emOutroGrupo = logado && Number(status.idGrupo) !== Number(this.cfg.grupoUraId);
    if (!emOutroGrupo) {
      if (logado) this.registrarTrocaParaUra(ramal, agora);
      this.esquecerGrupoLogado(ramal, logado);
      return false;
    }
    if (!this.foraDoGrupoDesde.has(ramal)) this.foraDoGrupoDesde.set(ramal, agora);
    if (agora - this.foraDoGrupoDesde.get(ramal) < (this.cfg.alinharAposMs ?? 30_000)) return true; // a discadora ainda pode trocar

    if (!this.logadosEmOutroGrupo.has(ramal)) this.avisarPresoEmOutroGrupo(ramal, status);
    if (classe === Classe.LIVRE) this.alinharLoginEmSegundoPlano(ramal, this.cfg.grupoUraId);
    return true;
  }

  avisarPresoEmOutroGrupo(ramal, status) {
    this.logadosEmOutroGrupo.set(ramal, { ramal, grupoLogado: status.idGrupo, grupo: status.grupo ?? null });
    this.log.aviso(`Ramal ${ramal} está no grupo da URA, mas a telefonia continua logada em "${status.grupo ?? '?'}" `
      + `(grupo ${status.idGrupo}): a derivação dos robôs não chega nele. Livre, é relogado; em ligação, espera.`);
  }

  /**
   * Leva a telefonia para o grupo em que a pessoa está vinculada (alinhar-login.js).
   * Em segundo plano, para não atrasar o ciclo; uma vez por ramal a cada 60 s.
   */
  alinharLoginEmSegundoPlano(ramal, idGrupo) {
    if (!this.cfg.alinharLogin || this.alinhandoLogin.has(ramal)) return;
    const agora = Date.now();
    if (agora - (this.ultimoAlinhamento.get(ramal) || 0) < INTERVALO_ALINHAMENTO_MS) return;

    this.ultimoAlinhamento.set(ramal, agora);
    this.alinhandoLogin.add(ramal);
    alinharLogin({ client: this.client, ramal, idGrupo, dryRun: this.cfg.dryRun, log: this.log, esperaMs: this.cfg.esperaLoginMs })
      .finally(() => this.alinhandoLogin.delete(ramal));
  }

  /**
   * A telefonia acabou de passar para a URA (era de outro grupo, ou a pessoa
   * acabou de ser movida): a carência (CARENCIA_TROCA_GRUPO_MS) começa agora.
   */
  registrarTrocaParaUra(ramal, agora) {
    if (!this.foraDoGrupoDesde.has(ramal) && !this.aguardandoTroca.has(ramal)) return;
    this.aguardandoTroca.delete(ramal);
    this.trocouEm.set(ramal, agora);
    const carencia = this.cfg.carenciaTrocaMs ?? 0;
    if (carencia > 0) this.log.info(`Ramal ${ramal}: telefonia na URA; conta como livre para os robôs em ${Math.round(carencia / 1000)} s.`);
  }

  esquecerGrupoLogado(ramal, logadoNaUra) {
    this.foraDoGrupoDesde.delete(ramal);
    if (this.logadosEmOutroGrupo.delete(ramal) && logadoNaUra) this.log.info(`Ramal ${ramal} agora está logado no grupo da URA.`);
  }

  /** [NOVO] Limite de ociosidade sem a prioridade: 2 min com a URA cheia (URA_CHEIA_TEMPO_MIN), senão o TEMPO_MIN. */
  limiteOciosoBaseMs() {
    if (this.papel === 'robos') return this.retrato?.limiteBaseMs ?? this.cfg.tempoNaUraMs; // [NOVO] do retrato
    return this.emUraCheia() && this.cfg.tempoNaUraCheiaMs ? this.cfg.tempoNaUraCheiaMs : this.cfg.tempoNaUraMs;
  }

  /**
   * [NOVO] Limite de ociosidade deste ramal: o base mais a escada do tempo de casa (entre os
   * humanos não fixos da URA, o ramal maior ganha 0 e cada posição acima, PRIORIDADE_RAMAL_PASSO_S).
   */
  limiteOciosoMs(ramal) {
    if (this.papel === 'robos') { // [NOVO] o que falta, pelo "sai em" do retrato
      const saiEm = this.saidas.get(String(ramal));
      const desde = this.statusUra.get(ramal)?.livreDesde;
      return saiEm != null && desde != null ? saiEm - desde : Infinity;
    }
    const concorrentes = this.humanosNaUra().filter((r) => !this.permanentes.has(String(r)));
    return this.limiteOciosoBaseMs() + bonusDeAntiguidade(ramal, concorrentes, {
      passoMs: this.cfg.prioridadeRamalPassoMs ?? 0, maxMs: this.cfg.prioridadeRamalMaxMs ?? 0,
    });
  }

  /** [NOVO] Conta operacional de supervisor (não fica na URA; contas-supervisores.js). */
  ehContaDeSupervisor(ramal) {
    return Boolean(this.contasSupervisores?.eh(ramal));
  }

  deveDevolver(ramal, agora) {
    // [NOVO] No de robôs, quem decide a saída é o de pessoas: vale o "sai em" do retrato (sem ele, ninguém sai).
    if (this.papel === 'robos') {
      const saiEm = this.saidas.get(String(ramal));
      return saiEm != null && agora >= saiEm;
    }
    const info = this.statusUra.get(ramal);
    if (!info || this.emTransferencia.has(ramal)) return false;
    // [NOVO] URA cheia sem saída: ninguém volta ao Ativo sozinho (mover à mão continua valendo).
    if (this.semSaidaDaUra(agora)) return false;
    // [NOVO] Conta de supervisor: sai assim que não estiver em ligação (nem fixa fica), a não ser posta à mão.
    if (this.ehContaDeSupervisor(ramal) && this.travadoEm(ramal) !== 'ura') {
      return info.classe === Classe.LIVRE || info.classe === Classe.OUTRO;
    }
    // Fixos ficam na URA de vez: o ocioso não vale (deslogado segue a regra normal).
    if (this.permanentes.has(String(ramal)) && info.classe !== Classe.OFFLINE) return false;
    // Travado à mão na URA pelo painel: fica até liberarem.
    if (this.travadoEm(ramal) === 'ura') return false;
    // [NOVO] Preso no grupo antigo e livre além do limite: não recebe derivação e só ocupa a vaga. Volta ao Ativo.
    if (info.presoLivreDesde != null && agora - info.presoLivreDesde >= this.limiteOciosoMs(ramal)) return true;
    return deveVoltarAoAtivo({
      classe: info.classe, livreDesde: info.livreDesde, agora, ociosoMs: this.limiteOciosoMs(ramal), movido: this.movidos[ramal],
      offlineDesde: info.offlineDesde, offlineMs: this.cfg.offlineVoltaAposMs,
    });
  }

  /**
   * Quem o rodízio moveu volta ao grupo de origem; os demais, ao grupo do Ativo
   * do supervisor; sem ele, ao grupo de onde o roteador o tirou (se for do Ativo).
   */
  async grupoDeVolta(ramal) {
    const daEquipe = this.fixoPeloPainel(ramal)?.grupoId; // [NOVO] a equipe escolhida no painel
    if (daEquipe != null) return daEquipe;
    const movido = this.movidos[ramal];
    if (movido) return movido.origemGrupoId;
    const doSupervisor = await this.grupoDoSupervisor(ramal);
    if (doSupervisor != null) return doSupervisor;
    const origem = this.elegiveis?.grupoDeOrigem?.(ramal) ?? null;
    return origem != null && (this.cfg.gruposAtivosIds || []).includes(origem) ? origem : null;
  }

  async grupoDoSupervisor(ramal) {
    if (!this.diretorio) return null;
    try {
      await this.diretorio.atualizar();
      return this.diretorio.grupoAtivoDoOperador(ramal);
    } catch (e) {
      this.log.debug(`Diretório indisponível para o ramal ${ramal}: ${e.message}`);
      return null;
    }
  }

  async devolverAoAtivo(ramal) {
    const r = await this.moverParaAtivo(ramal, this.ehContaDeSupervisor(ramal) ? 'conta de supervisor não fica na URA' : null);
    if (r.ok) this.esperandoAtender.add(ramal); // [NOVO] só sobe de novo depois de atender no Ativo
    // [NOVO] Passou do tempo e não saiu: diz por quê (uma vez, até conseguir).
    this.naoSaiu ??= new Set();
    if (r.ok) this.naoSaiu.delete(ramal);
    else if (!this.semGrupoAvisados.has(ramal) && !this.naoSaiu.has(ramal)) { // sem grupo já tem o aviso dele
      this.naoSaiu.add(ramal);
      this.log.aviso(`Ramal ${ramal} passou do tempo livre na URA, mas não voltou ao Ativo: ${r.erro}.`);
    }
  }

  /**
   * URA → Ativo, ao grupo de volta dele. @param {string} [motivo] - para o log (padrão: o da regra do ocioso)
   * @returns {Promise<{ ok: boolean, erro?: string }>}
   */
  async moverParaAtivo(ramal, motivo = null) {
    const info = this.statusUra.get(ramal) || {};
    const destino = await this.grupoDeVolta(ramal);
    if (destino == null) {
      this.avisarSemGrupo(ramal);
      return { ok: false, erro: 'sem grupo do Ativo identificável' };
    }

    const ok = await this.comTrava(ramal, () => this.transferencias.transferir(ramal, destino));
    if (!ok) return { ok: false, erro: 'a transferência não foi aceita agora' };

    delete this.movidos[ramal];
    this.ramaisUra.delete(ramal);
    // A tela "Operadores online" segue mostrando o último status até a próxima leitura (ts 0: já vencida).
    if (info.detalhe) (this.statusAtivo ??= new Map()).set(String(ramal), { classe: info.classe, ts: 0, detalhe: info.detalhe });
    this.statusUra.delete(ramal);
    this.aguardandoTroca.delete(ramal);
    this.trocouEm.delete(ramal);
    this.vigiarNoAtivo(ramal, destino);
    this.salvar();
    const limite = info.classe === Classe.LIVRE && !motivo ? `, limite ${formatarMinSeg(this.limiteOciosoMs(ramal))}${this.emUraCheia() ? ' na URA cheia' : ''}` : '';
    this.log.info(`URA→ATIVO ramal=${ramal} destino=${destino} (motivo: ${motivo ?? motivoDaVolta({ ...info, agora: Date.now() })}${limite})`);
    return { ok: true };
  }

  /**
   * Passa a vigiar no Ativo quem acabou de voltar, sem esperar a próxima
   * leitura dos grupos: uma ligação curta logo após a volta já o traz à URA.
   */
  vigiarNoAtivo(ramal, idGrupo) {
    const incluir = (g) => ({ ...g, ramaisOperadores: [...new Set([...(g.ramaisOperadores || []).map(String), ramal])] });
    this.gruposAtivos = this.gruposAtivos.map((g) => (g.idGrupoUsuario === idGrupo ? incluir(g) : g));
  }

  avisarSemGrupo(ramal) {
    if (this.semGrupoAvisados.has(ramal)) return;
    this.semGrupoAvisados.add(ramal);
    this.log.aviso(`Ramal ${ramal} ocioso na URA, mas sem grupo do Ativo identificável (supervisor?). `
      + 'Fica na URA. Rode npm run conferir:supervisores e defina o grupo em SUPERVISORES_GRUPOS_FILE (ex.: { "ROBSON JUNIOR": 20 }).');
  }

  // ───────────────────────────── Modo pânico ─────────────────────────────

  /** URA calma agora? (o status manual do painel, se houver; senão, o termômetro) */
  uraPassivaAgora() {
    if (this.papel === 'robos') return Boolean(this.retrato?.passiva); // [NOVO] do retrato
    if (this.statusDaUra) return this.statusDaUra.atual(this.termometro) === 'calma';
    return Boolean(this.termometro?.calma());
  }

  /**
   * Alguém da URA começou a atender (derivação): mede a URA passiva, o termômetro e o relatório do dia.
   * @param {number|null} [esperaMs] - quanto ele esperou livre até a ligação chegar
   */
  registrarDerivacao(agora, esperaMs = null, ramal = null) {
    if (this.papel === 'pessoas') this.filaParaOutroLado.por({ tipo: 'derivacao', ts: agora, esperaMs, ramal }); // [NOVO] a taxa é de lá
    this.ultimoAtendimentoUraEm = agora;
    this.derivacoesRecentes.push(agora);
    this.descartarAntigas(agora);
    this.indicadores?.registrarDerivacao(agora);
    this.termometro?.registrarDerivacao(agora, esperaMs);
    this.estatisticas?.registrarDerivacao(agora, ramal, esperaMs);
  }

  /** Fim do ciclo da URA: amostra para o termômetro e o relatório do dia. */
  amostrarDia(agora) {
    if (this.papel === 'robos') return; // [NOVO] o relatório do dia e os indicadores são do de pessoas
    const amostra = { livres: this.ultimosLivres ?? 0, robosLigados: this.robos.situacao(this.ramaisRobos.length).ligados };
    this.indicadores?.amostrar(agora, amostra);
    // Quem está livre agora (e conta para os robôs): há quanto tempo espera uma ligação.
    const esperasEmCursoMs = livresUteis([...this.ramaisUra], this.statusUra)
      .map((r) => this.statusUra.get(r)?.livreDesde)
      .filter((desde) => desde != null)
      .map((desde) => agora - desde);
    const termometro = this.termometro?.amostrar(agora, { esperasEmCursoMs }) ?? null;
    const pausas = this.humanosNaUra().map((r) => this.statusUra.get(r)).filter((s) => s?.classe === Classe.OUTRO && s.detalhe?.pausa)
      .map((s) => s.detalhe.pausa);
    // [NOVO] relatório por atendente: cada humano da URA e o status dele agora
    const operadores = this.humanosNaUra().map((ramal) => {
      const s = this.statusUra.get(ramal);
      return {
        ramal, nome: s?.detalhe?.nome ?? null, classe: s?.classe ?? null,
        pausa: s?.classe === Classe.OUTRO ? s?.detalhe?.pausa ?? null : null,
        statusDesde: s?.detalhe?.statusDesde ?? null, livreDesde: s?.livreDesde ?? null,
      };
    });
    this.estatisticas?.amostrar(agora, {
      ...amostra, panico: this.panicoTipo, termometro: this.statusAtualDaUra() ?? termometro, pausas, operadores,
      // [NOVO] robôs no automático e sem robôs por livre escolhido à mão: a hora vale para as sugestões
      naConfig: this.robosNaConfig(agora),
    });
  }

  /** [NOVO] Status da URA que vale agora (manual ou do termômetro). */
  statusAtualDaUra() {
    if (this.papel === 'robos') return this.retrato?.statusUra ?? null; // [NOVO] do retrato
    return this.statusDaUra ? this.statusDaUra.atual(this.termometro) : this.termometro?.estado ?? null;
  }

  /** [NOVO] Humanos da lista da URA (sem robô e sem operador virtual). */
  humanosNaUra() {
    const robos = new Set(this.ramaisRobos.map(String));
    return [...this.ramaisUra].filter((r) => !robos.has(String(r)) && !ehOperadorVirtual(this.statusUra.get(r)?.detalhe?.nome));
  }

  /**
   * [NOVO] Ligação da URA terminou (webhook 4 ou 5): lead derivado ou transbordo, para o painel.
   * @param {{ chave: string|null, derivou: boolean, motivo: string, filaSeg: number|null }} encerramento
   */
  registrarEncerramentoUra(encerramento, agora = Date.now()) {
    this.ultimoEncerramentoEm = agora;
    this.estatisticas?.registrarEncerramento(agora, encerramento, 'webhook');
  }

  /**
   * [NOVO] O mesmo, pelo relatório de ligações da Argus (vigia de callbacks): funciona sem os
   * webhooks. A chave (idLigacao) é a mesma do webhook: a ligação conta uma vez só.
   */
  registrarEncerramentoDoRelatorio(encerramento, agora = Date.now()) {
    return this.estatisticas?.registrarEncerramento(agora, encerramento, 'relatório') ?? false;
  }

  /** [NOVO] GET /metricas/hoje: leads derivados, transbordos e a espera, do dia (00:00 até agora). */
  metricasHoje() {
    const r = this.estatisticas?.resumo() ?? null;
    return {
      dia: r?.dia ?? null,
      leadsDerivadosHoje: r ? r.leadsDerivados : null,
      transbordosHoje: r ? r.transbordos : null,
      transbordosPorMotivo: r?.transbordosPorMotivo ?? {},
      filaClienteMediaSeg: r?.filaMediaSeg ?? null,
      esperaLivresSeg: this.termometro ? this.termometro.resumo().esperaSeg : null,
      // Ligações esperando na fila agora: a API da Argus não tem esse dado em tempo real
      // (só o painel deles). Fica null até existir uma fonte (ex.: um webhook de entrada na fila).
      emFilaAgora: null,
      ultimoWebhookEncerramento: this.ultimoEncerramentoEm ? new Date(this.ultimoEncerramentoEm).toISOString() : null,
      // [NOVO] a última ligação contada (webhook ou relatório), e de onde veio
      ultimoEncerramento: r?.ultimoEncerramento ?? null,
    };
  }

  // ───────────────────────────── Webhook ─────────────────────────────

  /**
   * Um operador começou a atender (webhook da Argus).
   * Na URA: marca como em atendimento e reavalia os robôs na hora.
   * No Ativo: registra o atendimento para o rodízio.
   */
  registrarAtendimento(ramal) {
    if (!this.ramaisUra.has(ramal)) {
      this.atenderamNoAtivo.add(ramal);
      return;
    }
    const anterior = this.statusUra.get(ramal);
    const agora = Date.now();
    this.statusUra.set(ramal, { classe: Classe.ATENDIMENTO, ts: agora, doWebhook: true, detalhe: anterior?.detalhe ? { ...anterior.detalhe, pausa: null, statusDesde: agora } : null });
    if (anterior?.classe === Classe.ATENDIMENTO) this.ultimoAtendimentoUraEm = agora;
    else this.registrarDerivacao(agora, anterior?.livreDesde != null ? agora - anterior.livreDesde : null, ramal);
    this.log.debug(`webhook: ${ramal} em atendimento na URA`);
    this.avaliarRobos().catch((e) => this.log.erro(`Falha ao avaliar robôs após webhook: ${e.message}`));
  }

  // ───────────────────────────── Raio-x dos callbacks ─────────────────────────────

  /**
   * [NOVO] PUT /ura/status { status, modo }: a supervisão fixa o status da URA (manual)
   * ou devolve ao termômetro (automático). Vale para todos e muda a regra do pânico.
   * @throws {Error} status/modo inválidos
   */
  definirStatusUra(pedido, por = null) {
    const { mudou } = this.statusDaUra.definir(pedido, por);
    this.avaliarRobos().catch((e) => this.log.erro(`Falha ao avaliar robôs após mudar o status da URA: ${e.message}`));
    return { ...this.statusDaUra.resumo(this.termometro), mudou };
  }

  /** [NOVO] Quem do Ativo pode voltar para a URA ao retomar (vendeu hoje, meta de ontem ou fixo). null = sem lista. */
  elegiveisNoAtivo() {
    if (!this.elegiveis) return null;
    return this.operadoresDoAtivo().filter(({ ramal }) => this.podeIrParaUra(ramal));
  }

  /**
   * [NOVO] POST /operadores/retomar-rodizio: desliga a retenção e leva para a URA, na
   * hora, quem do Ativo é elegível. Daí em diante o rodízio segue normal. Sem lista
   * de elegíveis (RODIZIO_SO_ELEGIVEIS=0), ninguém é movido: o rodízio gira todos.
   * @returns {Promise<{ movidos: string[], erros: Array<{ ramal, erro }>, semLista: boolean, mudou: boolean }>}
   */
  async retomarRodizio(por = null) {
    const mudou = Boolean(await this.retencao?.desligar(por));
    await this.elegiveis?.atualizar();
    const lista = this.elegiveisNoAtivo();
    if (!lista) return { movidos: [], erros: [], semLista: true, mudou };
    const alvos = porAntiguidade(lista, (a) => a.ramal); // [NOVO] ramal menor volta primeiro
    const movidos = [];
    const erros = [];
    await mapearComLimite(alvos, this.cfg.concorrencia ?? 5, async ({ ramal, grupo }) => {
      if (await this.moverParaUra(ramal, grupo)) movidos.push(ramal);
      else erros.push({ ramal, erro: 'a transferência não foi aceita agora' });
    });
    this.log.aviso(`Retomar rodízio da URA${por ? ` (${por})` : ''}: ${movidos.length} voltaram para a URA${erros.length ? `, ${erros.length} erro(s)` : ''}.`);
    if (movidos.length) this.avaliarRobos().catch((e) => this.log.erro(`Falha ao avaliar robôs após retomar o rodízio: ${e.message}`));
    return { movidos, erros, semLista: false, mudou };
  }

  /** POST/DELETE /ura/passiva (página /ura antiga): o mesmo que o status manual CALMA / automático. */
  /** [NOVO] "Regra do fixo" ligada? (botão do painel; sem escolha, ELEGIVEIS_PERMANENTES_URA) */
  regraDoFixoLigada() {
    return this.regraDoFixo ? this.regraDoFixo.ligado() : Boolean(this.cfg.elegiveisPermanentesUra);
  }

  /**
   * [NOVO] POST/DELETE /ura/regra-do-fixo: liga (elegíveis do dia na URA de vez) ou desliga (regra do
   * ocioso; os fixos de verdade continuam). Vale na hora e até alguém trocar.
   */
  async definirRegraDoFixo(ligado) {
    if (!this.regraDoFixo) throw new Error('Regra do fixo indisponível neste serviço.');
    const mudou = this.regraDoFixo.definir(Boolean(ligado));
    await this.atualizarPermanentes();
    return { ...this.regraDoFixo.resumo(), mudou, elegiveisNaUraDeVez: this.elegiveisPermanentes.size };
  }

  definirUraPassiva(ligado) {
    const r = this.definirStatusUra(ligado ? { status: 'calma', modo: 'manual' } : { modo: 'automatico' }, 'página /ura');
    return { ...this.uraPassivaResumo(), mudou: r.mudou };
  }

  /** A "URA passiva" de antes: o status manual em calma. */
  uraPassivaResumo() {
    const e = this.statusDaUra?.escolha;
    const ligado = Boolean(e && e.modo === 'manual' && e.status === 'calma');
    return { ligado, desde: ligado ? e.desde : null };
  }

  /**
   * [NOVO] Quem o "Alocar Todos no Ativo" moveria: humanos da URA que não são fixos.
   * O filtro é sempre aqui (nunca no painel).
   */
  candidatosAoAtivo() {
    const humanos = this.humanosNaUra();
    return {
      elegiveis: humanos.filter((r) => !this.permanentes.has(String(r))),
      fixos: humanos.filter((r) => this.permanentes.has(String(r))),
    };
  }

  /**
   * [NOVO] POST /operadores/transferir-ura-ativo: todos os humanos da URA que não são
   * fixos voltam ao Ativo (cada um ao seu grupo de volta, como na regra do ocioso) e
   * ficam lá: liga a retenção (ninguém sobe até "Retomar rodízio da URA").
   * Com a URA cheia ligada, desliga antes.
   * Respeita o DRY_RUN (transferencias.js).
   * @returns {Promise<{ movidos: string[], ignorados: Array<{ ramal, motivo }>, erros: Array<{ ramal, erro }>, uraCheiaDesligada: boolean }>}
   */
  async transferirUraParaAtivo(por = null) {
    // Antes de mover: o ciclo do Ativo não traz ninguém de volta no meio (nem o roteador, que lê o mesmo arquivo).
    await this.retencao?.ligar(por);
    const uraCheiaDesligada = Boolean(this.uraCheia && this.emUraCheia() && this.desligarUraCheia().mudou);
    const robos = new Set(this.ramaisRobos.map(String));
    const movidos = [];
    const ignorados = [];
    const erros = [];
    for (const ramal of [...this.ramaisUra]) {
      const nome = this.statusUra.get(ramal)?.detalhe?.nome ?? null;
      if (robos.has(String(ramal)) || ehOperadorVirtual(nome)) continue; // robô: nem conta
      if (this.permanentes.has(String(ramal))) {
        ignorados.push({ ramal, nome, motivo: this.motivoPermanente(ramal) });
        continue;
      }
      if (this.travadoEm(ramal) === 'ura') {
        ignorados.push({ ramal, nome, motivo: 'travado' });
        continue;
      }
      const r = await this.moverParaAtivo(ramal, 'alocar todos no Ativo');
      if (r.ok) movidos.push(ramal);
      else erros.push({ ramal, nome, erro: r.erro });
    }
    this.log.aviso(`Alocar todos no Ativo${por ? ` (${por})` : ''}: ${movidos.length} movido(s), ${ignorados.length} mantido(s) na URA (fixo ou travado), `
      + `${erros.length} erro(s)${uraCheiaDesligada ? '; URA cheia desligada' : ''}.`);
    if (movidos.length) this.avaliarRobos().catch((e) => this.log.erro(`Falha ao avaliar robôs após alocar todos no Ativo: ${e.message}`));
    return { movidos, ignorados, erros, uraCheiaDesligada };
  }

  // ───────────────────────────── Auxiliares ─────────────────────────────

  /** @returns {Promise<{ classe: string, status?: object }>} */
  async lerStatus(ramal) {
    try {
      const status = await this.client.statusOperador(ramal);
      if (this.ramaisComFalha.delete(ramal)) this.log.info(`Status do ramal ${ramal} voltou a ser lido.`);
      return { classe: classificarStatus(status, this.cfg.descricoesStatus), status };
    } catch (e) {
      this.avisarFalhaDeLeitura(ramal, e);
      return { classe: Classe.ERRO };
    }
  }

  /** Avisa uma vez por ramal (o ciclo da URA repete a leitura a cada POLL_URA_MS). */
  avisarFalhaDeLeitura(ramal, e) {
    if (this.ramaisComFalha.has(ramal)) return;
    this.ramaisComFalha.add(ramal);
    this.log.aviso(`Não foi possível ler o status do ramal ${ramal}: ${e.message}`);
  }

  /** Evita duas transferências simultâneas do mesmo ramal. */
  async comTrava(ramal, fn) {
    if (this.emTransferencia.has(ramal)) return false;
    this.emTransferencia.add(ramal);
    try {
      return await fn();
    } finally {
      this.emTransferencia.delete(ramal);
    }
  }

  // ───────────────────────── [NOVO] Mexer à mão pelo painel ─────────────────────────

  /** Onde a supervisão travou o ramal à mão (null = o rodízio decide). @returns {'ativo'|'ura'|null} */
  travadoEm(ramal) {
    return this.travas?.onde(ramal) ?? null;
  }

  /** Humano que o painel pode mexer: na lista da URA ou num grupo do Ativo. @returns {'ura'|'ativo'|null} */
  ondeEsta(ramal) {
    const r = String(ramal);
    if (this.ramaisRobos.map(String).includes(r)) return null;
    if (this.ramaisUra.has(r)) return ehOperadorVirtual(this.statusUra.get(r)?.detalhe?.nome) ? null : 'ura';
    return this.gruposAtivos.some((g) => (g.ramaisOperadores || []).map(String).includes(r)) ? 'ativo' : null;
  }

  /** Grupo do Ativo em que o ramal está agora (null = não está no Ativo). */
  grupoNoAtivo(ramal) {
    const g = this.gruposAtivos.find((x) => (x.ramaisOperadores || []).map(String).includes(String(ramal)));
    return g ? g.idGrupoUsuario : null;
  }

  /**
   * POST /operadores/mover: a supervisão manda para o Ativo ou traz para a URA, e o
   * ramal fica travado lá (o rodízio e o roteador respeitam) até liberarem ou virar o dia.
   * @returns {Promise<{ ok: boolean, erro?: string, simulado?: boolean }>}
   */
  async moverManual(ramal, para, por = null, { rodizio = false } = {}) {
    const r = String(ramal);
    const onde = this.ondeEsta(r);
    if (!onde) return { ok: false, erro: `ramal ${r} não é um humano da URA nem do Ativo` };
    if (rodizio) return this.moverNoRodizio(r, onde, para, por);
    if (onde === para) {
      await this.travas?.travar(r, para, por);
      this.log.aviso(`Ramal ${r} travado no ${para === 'ura' ? 'grupo da URA' : 'Ativo'} pelo painel${por ? ` (${por})` : ''}.`);
      return { ok: true, jaEstava: true };
    }
    // Trava antes de mover: o ciclo seguinte não desfaz no meio (nem o roteador, que lê o mesmo arquivo).
    await this.travas?.travar(r, para, por);
    let ok;
    let erro;
    if (para === 'ativo') ({ ok, erro } = await this.moverParaAtivo(r, `mexido à mão pelo painel${por ? ` (${por})` : ''}`));
    else {
      ok = await this.moverParaUra(r, this.grupoNoAtivo(r));
      if (!ok) erro = 'a transferência não foi aceita agora';
    }
    if (!ok) {
      await this.travas?.liberar(r);
      return { ok: false, erro };
    }
    this.log.aviso(`Ramal ${r} → ${para === 'ura' ? 'URA' : 'Ativo'} à mão pelo painel${por ? ` (${por})` : ''}: o rodízio não mexe nele até liberarem.`);
    this.avaliarRobos().catch((e) => this.log.erro(`Falha ao avaliar robôs após mexer à mão: ${e.message}`));
    return { ok: true, simulado: Boolean(this.cfg.dryRun) };
  }

  /**
   * [NOVO] POST /operadores/mover { rodizio: true }: move sem travar. Até virar o dia ele conta como
   * elegível (volta à URA pelas regras normais) e, se for fixo, perde o "na URA de vez".
   */
  async moverNoRodizio(r, onde, para, por) {
    const quem = por ? ` (${por})` : '';
    const antes = this.travas?.noRodizio(r) ? null : (this.travas?.onde(r) ?? null);
    await this.travas?.colocarNoRodizio(r, para, por);
    await this.atualizarPermanentes();
    if (onde === para) {
      this.log.aviso(`Ramal ${r} no rodízio à mão pelo painel${quem}: segue o rodízio a partir ${para === 'ura' ? 'da URA' : 'do Ativo'}.`);
      return { ok: true, jaEstava: true };
    }
    let ok;
    let erro;
    if (para === 'ativo') ({ ok, erro } = await this.moverParaAtivo(r, `mexido à mão pelo painel, no rodízio${quem}`));
    else {
      ok = await this.moverParaUra(r, this.grupoNoAtivo(r));
      if (!ok) erro = 'a transferência não foi aceita agora';
    }
    if (!ok) {
      await this.travas?.tirarDoRodizio(r);
      if (antes) await this.travas?.travar(r, antes, por);
      await this.atualizarPermanentes();
      return { ok: false, erro };
    }
    this.log.aviso(`Ramal ${r} → ${para === 'ura' ? 'URA' : 'Ativo'} à mão pelo painel${quem}, no rodízio: o rodízio segue mexendo nele.`);
    this.avaliarRobos().catch((e) => this.log.erro(`Falha ao avaliar robôs após mexer à mão: ${e.message}`));
    return { ok: true, simulado: Boolean(this.cfg.dryRun) };
  }

  /** POST /operadores/liberar: o rodízio volta a decidir por ele. @returns {Promise<boolean>} true se estava travado */
  async liberarTrava(ramal, por = null) {
    const liberou = await this.travas?.liberar(String(ramal));
    if (liberou) this.log.aviso(`Ramal ${ramal} liberado para o rodízio pelo painel${por ? ` (${por})` : ''}.`);
    return Boolean(liberou);
  }

  // ───────────────────────── [NOVO] Tornar fixo pelo painel ─────────────────────────

  /** Fixo escolhido no painel (e que ainda vale: o ramal não mudou de dono). @returns {{ equipe, grupoId, desde }|null} */
  fixoPeloPainel(ramal) {
    const f = this.fixosPainel?.de(ramal);
    return f && this.fixosUra?.has(String(ramal)) ? { equipe: f.equipe, grupoId: f.grupoId, desde: f.desde } : null;
  }

  /** As equipes que o painel oferece (as fixas primeiro) e a de agora na Argus. */
  async equipesParaFixar(ramal) {
    await this.diretorio.atualizar();
    const fixas = new Set((this.cfg.equipesFixasUra ?? []).map((n) => this.diretorio.supervisorPorNome(n).supervisor?.nome).filter(Boolean));
    const equipes = this.diretorio.conferirSupervisores().supervisores
      .map((s) => ({ nome: s.nome, grupoId: s.idGrupo, grupo: s.grupo, fixa: fixas.has(s.nome) }))
      .sort((a, b) => Number(b.fixa) - Number(a.fixa) || a.nome.localeCompare(b.nome, 'pt-BR'));
    const vinculo = this.diretorio.operadorPorRamal(ramal)?.vinculos.find((v) => v.idSupervisor != null);
    return { equipes, atual: vinculo ? this.diretorio.supervisorDoVinculo(vinculo).nome ?? vinculo.nomeSupervisor : null };
  }

  /**
   * POST /operadores/fixar: fixo na URA todo dia, até tirarem. Solta a trava do dia e já leva para a URA;
   * se a Argus não aceitar agora, sobe quando ficar livre.
   * @param {string|null} equipe - supervisor da equipe (o grupo do Ativo dela vira o de volta); null = a da Argus
   */
  async fixarNaUra(ramal, equipe, por = null) {
    const r = String(ramal);
    const onde = this.ondeEsta(r);
    if (!onde) return { ok: false, erro: `ramal ${r} não é um humano da URA nem do Ativo` };
    if (this.ehContaDeSupervisor(r)) return { ok: false, erro: 'conta de supervisor não fica na URA' };
    const escolhida = equipe ? (await this.equipesParaFixar(r)).equipes.find((e) => e.nome === equipe) : null;
    if (equipe && !escolhida) return { ok: false, erro: `equipe "${equipe}" não encontrada na Argus` };

    await this.travas?.liberar(r);
    await this.travas?.tirarDoRodizio(r);
    await this.fixosPainel.fixar(r, { nome: this.nomeNoDiretorio(r), equipe: escolhida?.nome ?? null, grupoId: escolhida?.grupoId ?? null, por });
    await this.atualizarPermanentes();
    const quem = por ? ` (${por})` : '';
    this.log.aviso(`Ramal ${r} fixo na URA pelo painel${quem}${escolhida ? `, equipe ${escolhida.nome}` : ''}: vale todo dia, até tirarem.`);
    if (onde === 'ura') return { ok: true, jaEstava: true, simulado: Boolean(this.cfg.dryRun) };
    const subiu = await this.moverParaUra(r, this.grupoNoAtivo(r));
    if (subiu) this.avaliarRobos().catch((e) => this.log.erro(`Falha ao avaliar robôs após fixar: ${e.message}`));
    return { ok: true, pendente: !subiu, simulado: Boolean(this.cfg.dryRun) };
  }

  /** POST /operadores/desafixar: deixa de ser fixo (também o do .env ou da equipe fixa). Fica onde está e segue o rodízio. */
  async tirarDosFixos(ramal, por = null) {
    const r = String(ramal);
    const naBase = Boolean((await this.fixosDaBase?.())?.has(r));
    if (!naBase && !this.fixosPainel.de(r)) return { ok: false, erro: `ramal ${r} não é fixo` };
    await this.fixosPainel.tirar(r, { nome: this.nomeNoDiretorio(r), por, naBase });
    await this.atualizarPermanentes();
    this.log.aviso(`Ramal ${r} deixou de ser fixo na URA pelo painel${por ? ` (${por})` : ''}: segue o rodízio.`);
    return { ok: true };
  }

  /** Para o painel: quem está no Ativo agora (para "Trazer para a URA"). */
  noAtivoAgora() {
    const robos = new Set(this.ramaisRobos.map(String));
    return this.gruposAtivos.flatMap((g) => (g.ramaisOperadores || []).map(String)
      .filter((ramal) => !robos.has(ramal) && !this.ramaisUra.has(ramal))
      .map((ramal) => ({ ramal, nome: this.nomeNoDiretorio(ramal), grupo: g.idGrupoUsuario, grupoDesc: g.grupoUsuarioDesc ?? null,
        travado: this.travadoEm(ramal), noRodizio: Boolean(this.travas?.noRodizio(ramal)) })));
  }

  // ───────────────────────────── URA cheia ─────────────────────────────

  /** Ligada hoje? */
  emUraCheia(agora = Date.now()) {
    if (this.papel === 'robos') return Boolean(this.retrato?.uraCheia); // [NOVO] do retrato
    return Boolean(this.uraCheia?.ativa(new Date(agora)));
  }

  /** POST /ura/cheia. @returns {{ ligada: boolean, desde: string|null, mudou: boolean }} */
  ligarUraCheia() {
    if (this.retencao?.ativa) throw new Error('Rodízio pausado (todos no Ativo): retome o rodízio da URA antes de ligar a URA cheia.');
    const mudou = this.uraCheia.ligar();
    return { ...this.uraCheia.resumo(), mudou };
  }

  /** [NOVO] URA cheia com o rodízio de saída desligado (ninguém volta ao Ativo sozinho). */
  semSaidaDaUra(agora = Date.now()) {
    if (this.papel === 'robos') return false; // quem sai é decidido no de pessoas (vem no retrato)
    return Boolean(this.uraCheia?.semSaida?.(new Date(agora)));
  }

  /** [NOVO] POST/DELETE /ura/cheia/sem-saida. @throws {Error} ligar sem a URA cheia */
  definirSemSaidaDaUra(ligar) {
    if (!this.uraCheia) throw new Error('URA cheia indisponível neste serviço.');
    const mudou = this.uraCheia.definirSemSaida(ligar);
    return { ...this.uraCheia.resumo(), mudou };
  }

  /** DELETE /ura/cheia. */
  desligarUraCheia() {
    const mudou = this.uraCheia.desligar();
    this.emUraCheia();
    return { ...this.uraCheia.resumo(), mudou };
  }

  /** Quem está na URA e como está (painel da supervisão). Só dados do operador. */
  uraAgora() {
    const robos = new Set(this.ramaisRobos.map(String));
    const agora = Date.now();
    return [...this.ramaisUra].map((ramal) => {
      const s = this.statusUra.get(ramal);
      const travado = this.travadoEm(ramal);
      return {
        ramal,
        nome: s?.detalhe?.nome ?? null,
        classe: s?.classe ?? null,
        livreDesde: s?.livreDesde ? new Date(s.livreDesde).toISOString() : null,
        emCarencia: Boolean(s?.emCarencia),
        fixo: this.motivoPermanente(ramal) === 'fixo',
        // [NOVO] elegível do dia: fica na URA de vez como os fixos (ELEGIVEIS_PERMANENTES_URA)
        elegivelDoDia: this.motivoPermanente(ramal) === 'elegível do dia',
        // [NOVO] painel do receptivo: virtual (robô na lista), tipo da pausa e desde quando no status
        virtual: robos.has(String(ramal)) || ehOperadorVirtual(s?.detalhe?.nome),
        pausa: s?.classe === Classe.OUTRO ? s?.detalhe?.pausa ?? null : null,
        statusDesde: desdeDoStatus(s),
        travado,
        noRodizio: Boolean(this.travas?.noRodizio(ramal)),
        // [NOVO] quanto falta para voltar ao Ativo, ou por que não volta (só para quem está livre)
        saida: s ? saidaDaUra({
          classe: s.classe, livreDesde: s.livreDesde, agora, limiteMs: this.limiteOciosoMs(ramal),
          supervisor: this.ehContaDeSupervisor(ramal), fixo: this.permanentes.has(String(ramal)), motivoFixo: this.motivoPermanente(ramal) ?? 'fixo',
          travadoUra: travado === 'ura',
          emTransferencia: this.emTransferencia.has(ramal), semGrupo: this.semGrupoAvisados.has(ramal),
        }) : null,
      };
    });
  }

  /** IDs dos grupos de robôs ativos agora (ou os da configuração caso a Argus ainda não tenha sido lida). */
  gruposRobosIds() {
    if (this.gruposRobosAgora?.length) return this.gruposRobosAgora.map((g) => g.id);
    return this.cfg.gruposRobosIds || [];
  }

  // ───────────────────────────── [NOVO] Dois serviços: pessoas e robôs (separacao.js) ─────────────────────────────

  resumo() {
    return {
      papel: this.papel,
      robos: {
        ...this.robos.resumo(),
        total: this.ramaisRobos.length,
        porLivre: this.porLivreAgora(),
        // [NOVO] o que vale no automático, com o peso do status da URA
        porLivreComStatus: this.porLivreComStatus(),
        maxComUmLivre: this.maxComUmLivreAgora() || null,
        // [NOVO] a conta pela taxa real (null com ROBOS_CALCULO=fixo)
        calculo: this.calculoDosRobos(),
        modo: this.modoDosRobos(),
        // [NOVO] quem escolheu o modo no painel (sem escolha: o ROBOS_MODO do .env)
        modoDesde: this.modoRobos?.resumo().desde ?? null,
        modoPor: this.modoRobos?.resumo().por ?? null,
        manualAte: this.manualAte ? new Date(this.manualAte).toISOString() : null,
      },
      // [NOVO] OPL dos últimos 15 min e TOR da última hora (os alertas do painel leem daqui)
      indicadores: this.indicadores?.resumo() ?? null,
      // [NOVO] contas operacionais de supervisores (não ficam na URA)
      contasSupervisores: this.contasSupervisores?.lista() ?? [],
      // [NOVO] URA calma com URA cheia: de URA_CHEIA_LIVRES_MIN a URA_CHEIA_LIVRES_MAX livres
      uraCheiaLivres: this.resumoDosLivresDaUraCheia(),
      intervaloUraMs: this.intervaloUraMs(),
      ultimoLivreSaindo: this.ultimoSaindo ? { ramal: this.ultimoSaindo.ramal, desde: new Date(this.ultimoSaindo.desde).toISOString() } : null,
      ultimoWebhook: this.ultimoWebhookEm ? new Date(this.ultimoWebhookEm).toISOString() : null,
      uraLogadosEmOutroGrupo: [...this.logadosEmOutroGrupo.values()],
      elegiveisUra: this.elegiveis ? this.elegiveis.resumo() : { disponivel: false, total: null, desligado: true },
      fixosPermanentes: [...this.permanentes],
      // [NOVO] botão "Regra do fixo" (elegíveis do dia na URA de vez)
      regraDoFixo: this.regraDoFixo ? { ...this.regraDoFixo.resumo(), elegiveisNaUraDeVez: this.elegiveisPermanentes?.size ?? 0 } : null,
      uraAgora: this.uraAgora(),
      // [NOVO] quem está no Ativo agora (o painel oferece "Trazer para a URA")
      noAtivo: this.noAtivoAgora(),
      // [NOVO] tela "Operadores online"
      operadoresOnline: this.operadoresOnline(),
      operadoresDeslogados: this.operadoresDeslogados(),
      uraCheia: this.uraCheia ? this.uraCheia.resumo() : { ligada: false, desde: null },
      panico: {
        modo: this.emModoPanico(),
        ...(this.panico ? this.panico.resumo() : { ligado: false, desde: null }),
        ativoAgora: this.panicoDesde ? new Date(this.panicoDesde).toISOString() : null,
        motivo: this.panicoMotivo,
        tipo: this.panicoTipo,
        antesDeSairMs: this.cfg.panicoAntesDeSairMs ?? 0,
        fixoOciosoMs: this.cfg.panicoFixoOciosoMs ?? null,
        fixoReduzirMs: this.cfg.panicoFixoReduzirMs ?? null,
        uraPassiva: this.uraPassivaResumo(), // a página /ura antiga
        passivaAgora: this.uraPassivaAgora(),
      },
      termometro: this.termometro ? this.termometro.resumo() : null,
      // [NOVO] status da URA (manual ou automático), o mesmo para todos no painel
      statusUra: this.statusDaUra ? this.statusDaUra.resumo(this.termometro) : null,
      // [NOVO] quantos o "Alocar Todos no Ativo" moveria e quantos fixos ficam (o filtro é daqui)
      transferenciaUraAtivo: (() => {
        const { elegiveis, fixos } = this.candidatosAoAtivo();
        return { elegiveis: elegiveis.length, fixos: fixos.length, uraCheiaLigada: this.emUraCheia() };
      })(),
      // [NOVO] "Alocar Todos no Ativo" segura todos lá até retomar; quantos voltariam ao retomar
      retencaoAtivo: { ...(this.retencao ? this.retencao.resumo() : { ativa: false, desde: null, por: null }), elegiveisParaVoltar: this.elegiveisNoAtivo()?.length ?? null },
      // [NOVO] limites das pausas (src/config/pausas.js), para o painel marcar a pausa excedida
      pausasLimitesMin: LIMITES_PAUSA,
      relatorio: this.estatisticas ? this.estatisticas.resumo() : null,
      // [NOVO] botão "Teto do mapa": ligado, e o teto que vale com os livres de agora (null = sem teto)
      tetoDoMapa: this.tetoDoMapa ? {
        ...this.tetoDoMapa.resumo(), tetos: this.tetosDoMapaAgora(), agora: this.tetoDoMapaPara(this.ultimosLivres ?? 0),
      } : null,
      // [NOVO] botão "Bloquear desligamento de robôs em atendimento"
      bloqueioEmLigacao: this.bloqueioEmLigacao ? this.bloqueioEmLigacao.resumo() : null,
      ajusteRobos: this.ajuste ? this.ajuste.resumo() : null,
      dryRun: Boolean(this.cfg.dryRun),
      desligandoAutomacao: this.desligandoAutomacao,
      ramaisUra: [...this.ramaisUra],
      movidos: this.movidos,
      gruposAtivos: this.gruposAtivos.map((g) => g.idGrupoUsuario),
      // [NOVO] grupos de robôs identificados agora (id, nome, quantidade de robôs)
      gruposRobos: (this.gruposRobosAgora || []).map((g) => ({
        id: g.id,
        nome: g.nome,
        robos: g.robos ?? g.ramais?.length ?? 0,
      })),
      // [NOVO] todos os grupos de robôs disponíveis para seleção
      gruposRobosDisponiveis: (this.gruposRobosDisponiveis || []).map((g) => ({
        id: g.id,
        nome: g.nome,
        robos: g.robos ?? g.ramais?.length ?? 0,
      })),
      // [NOVO] grupo de robôs manualmente selecionado (ou null para todos/automático)
      grupoRobos: this.grupoRobos?.resumo() ?? null,
      // [NOVO] no de pessoas, os robôs como o benura-robos disse na última resposta
      ...(this.papel === 'pessoas' && this.resumoDosRobosRemoto ? this.resumoDosRobosRemoto : {}),
      // [NOVO] a Argus vista por este serviço nos últimos 15 min (painel, aba Serviços)
      saudeArgus: this.client?.saude?.resumo?.() ?? null,
      // [NOVO] o benura-robos respondendo? (null fora do de pessoas)
      servicoDosRobos: this.papel === 'pessoas' ? {
        respondendo: this.robosRespondeuEm != null && !this.robosSemResposta,
        respondeuEm: this.robosRespondeuEm ? new Date(this.robosRespondeuEm).toISOString() : null,
        emergencia: Boolean(this.emergenciaDosRobos),
      } : null,
    };
  }
}

// [NOVO] Os robôs e a separação ficam em arquivos próprios (mesmos métodos, mesmo `this`).
Object.assign(RodizioService.prototype, metodosDosRobos, metodosDaSeparacao);

module.exports = { RodizioService };
