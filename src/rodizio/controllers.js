'use strict';
/**
 * Rotas HTTP do rodízio: saúde, webhooks da Argus, modo manual dos robôs, pânico e URA cheia.
 *
 * Um único endereço recebe todos os webhooks configurados na Argus e os
 * distribui: início de atendimento → rodízio; encerramento de URA → retorno da fila e,
 * se o cliente desistiu na fila (callback), ajuste dos robôs por livre.
 */

const { interpretarWebhook, interpretarCallback, interpretarEncerramentoUra } = require('../domain/rodizio');
const { PAGINA_URA } = require('./pagina-ura');
const { AcaoRecusada } = require('./acoes-operador');

/**
 * @param {object} deps
 * @param {import('./rodizio.service').RodizioService} deps.rodizio
 * @param {import('../retorno-fila/retorno-fila.service').RetornoFilaService} [deps.retornoFila]
 * @param {{ ultimoCicloUra(): number, ultimoCicloAtivo(): number }} deps.ciclos
 * @param {import('./acoes-operador').AcoesOperador} [deps.acoes] - [NOVO] ações por atendente (aba Painel ARGUS)
 * @param {object} deps.logger
 */
function criarRotasDoRodizio({
  rodizio, retornoFila, risco = null, acoes = null, ciclos, logger, webhooksClientes = null, papel = 'tudo', repassarAosRobos = null,
}) {
  async function health() {
    // [NOVO] o benura-robos mostra só o que é dele
    if (papel === 'robos') return { status: 200, corpo: { lastLoopUra: ciclos.ultimoCicloUra(), uptime: process.uptime(), ...rodizio.resumoDosRobos() } };
    return {
      status: 200,
      corpo: {
        // Campos do script original (monitoramentos existentes continuam funcionando)
        lastLoopUra: ciclos.ultimoCicloUra(),
        lastLoopAtivo: ciclos.ultimoCicloAtivo(),
        uptime: process.uptime(),
        ...rodizio.resumo(),
      },
    };
  }

  /** Início de atendimento de um operador → rodízio (URA e robôs). */
  function encaminharAoRodizio(corpo) {
    const evento = interpretarWebhook(corpo);
    if (evento) rodizio.registrarAtendimento(evento.ramal);
  }

  /** Cliente desistiu da fila (callback) → ajuste dos robôs por livre. */
  function encaminharCallback(corpo) {
    const callback = interpretarCallback(corpo);
    if (callback) rodizio.registrarCallback(callback);
  }

  /** [NOVO] Ligação da URA terminou (webhooks 4 e 5) → leads derivados e transbordos do dia. */
  function encaminharEncerramento(corpo) {
    const encerramento = interpretarEncerramentoUra(corpo);
    if (encerramento) rodizio.registrarEncerramentoUra(encerramento);
  }

  /** Encerramento de URA → retorno da fila. Não bloqueia a resposta à Argus. */
  function encaminharAoRetorno(corpo) {
    if (!retornoFila) return;
    retornoFila.processar(corpo).catch((e) => logger.erro(`Retorno da fila falhou: ${e.message}`));
  }

  async function webhook({ corpo }) {
    logger.debug(`Webhook recebido (tipo ${corpo?.idTipoWebhook ?? '?'}).`);
    rodizio.registrarWebhookRecebido();
    encaminharAoRodizio(corpo);
    encaminharCallback(corpo);
    encaminharEncerramento(corpo);
    encaminharAoRetorno(corpo);
    return { status: 200, corpo: { ok: true } };
  }

  /** POST /robos/manual { minutos } — a supervisão assume os robôs pelo painel. */
  async function robosManual({ corpo }) {
    const minutos = Number(corpo?.minutos ?? 30);
    if (!(minutos > 0 && minutos <= 600)) return { status: 400, corpo: { erro: 'minutos deve estar entre 1 e 600' } };
    const ate = rodizio.assumirRobosManualmente(minutos);
    return { status: 200, corpo: { manualAte: new Date(ate).toISOString() } };
  }

  /** POST /robos/automatico — o BenURA volta a comandar os robôs. */
  async function robosAutomatico() {
    rodizio.devolverRobosAoBenura();
    return { status: 200, corpo: { manualAte: null } };
  }

  /** POST /robos/por-livre { valor } — a supervisão ajusta os robôs por livre na hora. */
  async function robosPorLivre({ corpo }) {
    const valor = Number(corpo?.valor);
    if (!Number.isFinite(valor) || valor < 1 || valor > 100) return { status: 400, corpo: { erro: 'valor deve ser um número entre 1 e 100' } };
    return { status: 200, corpo: rodizio.definirRobosPorLivre(valor) };
  }

  /** GET /ura — página para ligar/desligar a URA cheia e ajustar os robôs por livre. */
  async function paginaUra() {
    return { status: 200, html: PAGINA_URA };
  }

  /** POST /ura/cheia — quem atender no Ativo sobe, sem olhar elegíveis (a regra do ocioso continua valendo). */
  async function ligarUraCheia() {
    try {
      return { status: 200, corpo: rodizio.ligarUraCheia() };
    } catch (e) {
      return { status: 409, corpo: { erro: e.message } };
    }
  }

  /** DELETE /ura/cheia — o rodízio volta ao normal. */
  async function desligarUraCheia() {
    return { status: 200, corpo: rodizio.desligarUraCheia() };
  }

  /** [NOVO] POST /ura/cheia/sem-saida — com a URA cheia ligada, ninguém volta ao Ativo sozinho. */
  async function ligarSemSaida() {
    try {
      return { status: 200, corpo: rodizio.definirSemSaidaDaUra(true) };
    } catch (e) {
      return { status: 409, corpo: { erro: e.message } };
    }
  }

  /** [NOVO] DELETE /ura/cheia/sem-saida — o rodízio de saída (regra do ocioso) volta. */
  async function desligarSemSaida() {
    try {
      return { status: 200, corpo: rodizio.definirSemSaidaDaUra(false) };
    } catch (e) {
      return { status: 409, corpo: { erro: e.message } };
    }
  }

  /** POST /panico — liga a regra de pânico (com 1 livre ou menos, desliga os robôs). */
  async function ligarPanico() {
    return { status: 200, corpo: rodizio.definirPanico(true) };
  }

  /** DELETE /panico — desliga a regra de pânico (o BenURA não mexe nos robôs). */
  async function desligarPanico() {
    return { status: 200, corpo: rodizio.definirPanico(false) };
  }

  /** [NOVO] POST /ura/regra-do-fixo — elegíveis do dia na URA de vez; DELETE — volta a regra do ocioso. */
  async function ligarRegraDoFixo() {
    try {
      return { status: 200, corpo: await rodizio.definirRegraDoFixo(true) };
    } catch (e) {
      return { status: 409, corpo: { erro: e.message } };
    }
  }

  async function desligarRegraDoFixo() {
    try {
      return { status: 200, corpo: await rodizio.definirRegraDoFixo(false) };
    } catch (e) {
      return { status: 409, corpo: { erro: e.message } };
    }
  }

  /** [NOVO] POST /robos/bloquear-desligamento — robôs em ligação nunca são deslogados; DELETE — como antes. */
  async function ligarBloqueioEmLigacao() {
    return { status: 200, corpo: rodizio.definirBloqueioEmLigacao(true) };
  }

  async function desligarBloqueioEmLigacao() {
    return { status: 200, corpo: rodizio.definirBloqueioEmLigacao(false) };
  }

  /** [NOVO] POST /robos/teto-do-mapa — o automático respeita o teto do mapa de risco; DELETE — só sugestão. */
  async function ligarTetoDoMapa() {
    return { status: 200, corpo: rodizio.definirTetoDoMapa(true) };
  }

  async function desligarTetoDoMapa() {
    return { status: 200, corpo: rodizio.definirTetoDoMapa(false) };
  }

  /** POST /ura/passiva — URA passiva hoje: com 1 fixo livre, os robôs seguem até ele atender. */
  async function ligarUraPassiva() {
    return { status: 200, corpo: rodizio.definirUraPassiva(true) };
  }

  /** DELETE /ura/passiva — 1 fixo livre volta a desligar os robôs parados na hora. */
  async function desligarUraPassiva() {
    return { status: 200, corpo: rodizio.definirUraPassiva(false) };
  }

  /** [NOVO] PUT /ura/status { status, modo, por? } — fixa o status da URA (manual) ou volta ao termômetro (automatico). */
  async function definirStatusUra({ corpo }) {
    try {
      return { status: 200, corpo: rodizio.definirStatusUra({ status: corpo?.status, modo: corpo?.modo }, quem(corpo)) };
    } catch (e) {
      return { status: 400, corpo: { erro: e.message } };
    }
  }

  /** [NOVO] GET /metricas/hoje — leads derivados e transbordos do dia (webhooks 4 e 5 da Argus). */
  async function metricasHoje() {
    return { status: 200, corpo: rodizio.metricasHoje() };
  }

  /** [NOVO] GET /relatorio/periodo?dias=7|30 — relatório da semana ou do mês, com as sugestões (outro valor vira 7). */
  async function relatorioPeriodo({ req }) {
    if (!rodizio.estatisticas) return { status: 404, corpo: { erro: 'relatório indisponível' } };
    const dias = Number(new URL(req?.url ?? '/', 'http://x').searchParams.get('dias'));
    return { status: 200, corpo: rodizio.estatisticas.periodo(dias === 30 ? 30 : 7) };
  }

  /** [NOVO] POST /operadores/transferir-ura-ativo { por? } — humanos da URA, menos os fixos, para o Ativo. */
  async function transferirUraAtivo({ corpo }) {
    return { status: 200, corpo: await rodizio.transferirUraParaAtivo(quem(corpo)) };
  }

  /** [NOVO] POST /operadores/retomar-rodizio { por? } — fim do "todos no Ativo": quem vendeu volta para a URA na hora. */
  async function retomarRodizio({ corpo }) {
    return { status: 200, corpo: await rodizio.retomarRodizio(quem(corpo)) };
  }

  /**
   * [NOVO] Ações por atendente (aba Painel ARGUS): pausar, sair da pausa, ficar disponível,
   * deslogar, mover Ativo ↔ URA (com trava) e liberar a trava. Ramal no corpo.
   * Pedido inválido → 400; recusa da Argus ou mover que não deu → 409; Argus fora → 502.
   */
  const acao = (fn) => async ({ corpo }) => {
    if (!acoes) return { status: 404, corpo: { erro: 'ações por atendente indisponíveis' } };
    try {
      return { status: 200, corpo: await fn(corpo || {}) };
    } catch (e) {
      if (e instanceof AcaoRecusada) return { status: e.status, corpo: { erro: e.message } };
      logger.erro(`Ação por atendente falhou: ${e.message}`);
      return { status: 502, corpo: { erro: `a Argus não respondeu: ${e.message}` } };
    }
  };
  const pausasDisponiveis = acao(async (c) => ({ pausas: await acoes.pausasDisponiveis(c.ramal) }));
  const pausar = acao((c) => acoes.pausar(c.ramal, c.idPausa, quem(c)));
  const sairPausa = acao((c) => acoes.sairPausa(c.ramal, quem(c)));
  const ficarDisponivel = acao((c) => acoes.ficarDisponivel(c.ramal, quem(c)));
  const deslogar = acao((c) => acoes.deslogar(c.ramal, quem(c)));
  const mover = acao((c) => acoes.mover(c.ramal, c.para, quem(c), { rodizio: c.rodizio === true }));
  const liberar = acao((c) => acoes.liberar(c.ramal, quem(c)));
  const equipes = acao((c) => acoes.equipes(c.ramal));
  const fixar = acao((c) => acoes.fixar(c.ramal, c.equipe ?? null, quem(c)));
  const desafixar = acao((c) => acoes.desafixar(c.ramal, quem(c)));

  /** [NOVO] PUT /robos/modo { modo: automatico|panico|desligados } — o modo dos robôs, escolhido no painel. */
  async function definirModoRobos({ corpo }) {
    try {
      return { status: 200, corpo: rodizio.definirModoRobos(corpo?.modo, quem(corpo)) };
    } catch (e) {
      return { status: 400, corpo: { erro: e.message } };
    }
  }

  /** [NOVO] PUT /robos/grupo { grupoId: number|null } — seleção manual do grupo de robôs. */
  async function definirGrupoRobos({ corpo }) {
    try {
      return { status: 200, corpo: await rodizio.definirGrupoRobos(corpo?.grupoId, quem(corpo)) };
    } catch (e) {
      return { status: 400, corpo: { erro: e.message } };
    }
  }

  /** [NOVO] POST /robos/transferir-grupo { grupoOrigemId, grupoDestinoId, ramais? } — transferir robôs entre grupos. */
  async function transferirRobos({ corpo }) {
    try {
      return {
        status: 200,
        corpo: await rodizio.transferirRobosDeGrupo({
          grupoOrigemId: corpo?.grupoOrigemId,
          grupoDestinoId: corpo?.grupoDestinoId,
          ramais: corpo?.ramais,
          por: quem(corpo),
        }),
      };
    } catch (e) {
      return { status: 400, corpo: { erro: e.message } };
    }
  }

  /** Quem pediu (o painel manda o e-mail/IP da supervisão); só texto curto, vai para o log. */
  const quem = (corpo) => (typeof corpo?.por === 'string' ? corpo.por.slice(0, 120) : null);

  /** POST /automacao/encerrar-robos { derrubar? } — o painel está desligando a automação. */
  async function encerrarRobos({ corpo }) {
    return { status: 200, corpo: await rodizio.encerrarRobosParaDesligar({ derrubar: corpo?.derrubar === true }) };
  }

  /** GET /alertas — clientes de risco falando com um robô agora (telefone mascarado). */
  async function alertas() {
    if (!risco) return { status: 200, corpo: { ativo: false, alertas: [] } };
    return {
      status: 200,
      corpo: { ativo: true, alertas: risco.vigia.listar(), desligaRobos: risco.desligaRobos.resumo(), perfis: risco.perfis.resumo() },
    };
  }

  /** GET /perfis/risco — os clientes de risco (mais callbacks primeiro), telefone mascarado. */
  async function perfisDeRisco() {
    return { status: 200, corpo: { clientes: risco ? risco.perfis.maisArriscados(20) : [] } };
  }

  /** POST/DELETE /risco/desligar — desligar (ou não) os robôs quando um cliente de risco estiver em ligação. */
  const definirDesligaRobos = (ligado) => async () => {
    if (!risco) return { status: 404, corpo: { erro: 'perfis de clientes desligados (PERFIS_ATIVO=0)' } };
    const mudou = risco.desligaRobos.definir(ligado);
    return { status: 200, corpo: { ...risco.desligaRobos.resumo(), mudou } };
  };

  /**
   * [NOVO] Webhook de transferências para clientes (docs/webhook-clientes.md): o cliente se
   * cadastra com a URL dele e recebe { codigo, nome, mensagem } a cada transferência URA ↔ Ativo.
   */
  const comClientes = (fn) => async (args) => {
    if (!webhooksClientes) return { status: 404, corpo: { erro: 'webhook de transferências indisponível' } };
    return fn(args);
  };
  const idDoPedido = (req, corpo) => String(corpo?.id ?? new URL(req?.url ?? '/', 'http://x').searchParams.get('id') ?? '');
  const cadastrarCliente = comClientes(async ({ corpo }) => {
    try {
      const c = await webhooksClientes.assinaturas.cadastrar({ url: corpo?.url, nome: corpo?.nome });
      return { status: 201, corpo: { id: c.id, nome: c.nome, url: c.url, criadoEm: c.criadoEm, segredo: c.segredo } };
    } catch (e) {
      return { status: 400, corpo: { erro: e.message } };
    }
  });
  const listarClientes = comClientes(async () => {
    const situacao = webhooksClientes.aviso.situacao();
    return { status: 200, corpo: { clientes: webhooksClientes.assinaturas.listar().map((c) => ({ ...c, ...situacao[c.id] })) } };
  });
  const removerCliente = comClientes(async ({ req, corpo }) => {
    const removido = await webhooksClientes.assinaturas.remover(idDoPedido(req, corpo));
    return removido ? { status: 200, corpo: { removido: true } } : { status: 404, corpo: { erro: 'cliente não encontrado' } };
  });
  const testarCliente = comClientes(async ({ req, corpo }) => {
    const r = await webhooksClientes.aviso.testar(idDoPedido(req, corpo));
    return { status: r.ok ? 200 : r.erro === 'Cliente não encontrado.' ? 404 : 502, corpo: r };
  });

  /** [NOVO] POST /interno/ura — o retrato da URA do benura-rodizio (só no benura-robos; separacao.js). */
  async function receberRetrato({ corpo }) {
    return { status: 200, corpo: rodizio.receberRetrato(corpo ?? {}) };
  }

  const rotas = [
    { metodo: 'GET', caminho: '/health', handler: health },
    { metodo: 'POST', caminho: '/webhooks/clientes', handler: cadastrarCliente, protegida: true },
    { metodo: 'GET', caminho: '/webhooks/clientes', handler: listarClientes, protegida: true },
    { metodo: 'DELETE', caminho: '/webhooks/clientes', handler: removerCliente, protegida: true },
    { metodo: 'POST', caminho: '/webhooks/clientes/remover', handler: removerCliente, protegida: true },
    { metodo: 'POST', caminho: '/webhooks/clientes/testar', handler: testarCliente, protegida: true },
    { metodo: 'GET', caminho: '/alertas', handler: alertas },
    { metodo: 'GET', caminho: '/perfis/risco', handler: perfisDeRisco },
    { metodo: 'POST', caminho: '/risco/desligar', handler: definirDesligaRobos(true), protegida: true },
    { metodo: 'DELETE', caminho: '/risco/desligar', handler: definirDesligaRobos(false), protegida: true },
    { metodo: 'POST', caminho: '/panico', handler: ligarPanico, protegida: true },
    { metodo: 'POST', caminho: '/automacao/encerrar-robos', handler: encerrarRobos, protegida: true },
    { metodo: 'DELETE', caminho: '/panico', handler: desligarPanico, protegida: true },
    { metodo: 'POST', caminho: '/ura/passiva', handler: ligarUraPassiva, protegida: true },
    { metodo: 'POST', caminho: '/ura/regra-do-fixo', handler: ligarRegraDoFixo, protegida: true },
    { metodo: 'DELETE', caminho: '/ura/regra-do-fixo', handler: desligarRegraDoFixo, protegida: true },
    { metodo: 'POST', caminho: '/robos/teto-do-mapa', handler: ligarTetoDoMapa, protegida: true },
    { metodo: 'POST', caminho: '/robos/bloquear-desligamento', handler: ligarBloqueioEmLigacao, protegida: true },
    { metodo: 'DELETE', caminho: '/robos/bloquear-desligamento', handler: desligarBloqueioEmLigacao, protegida: true },
    { metodo: 'DELETE', caminho: '/robos/teto-do-mapa', handler: desligarTetoDoMapa, protegida: true },
    { metodo: 'DELETE', caminho: '/ura/passiva', handler: desligarUraPassiva, protegida: true },
    { metodo: 'PUT', caminho: '/ura/status', handler: definirStatusUra, protegida: true },
    { metodo: 'GET', caminho: '/metricas/hoje', handler: metricasHoje },
    { metodo: 'GET', caminho: '/relatorio/periodo', handler: relatorioPeriodo },
    { metodo: 'POST', caminho: '/operadores/transferir-ura-ativo', handler: transferirUraAtivo, protegida: true },
    { metodo: 'POST', caminho: '/operadores/retomar-rodizio', handler: retomarRodizio, protegida: true },
    { metodo: 'POST', caminho: '/operadores/pausas', handler: pausasDisponiveis, protegida: true },
    { metodo: 'POST', caminho: '/operadores/pausar', handler: pausar, protegida: true },
    { metodo: 'POST', caminho: '/operadores/sair-pausa', handler: sairPausa, protegida: true },
    { metodo: 'POST', caminho: '/operadores/ficar-disponivel', handler: ficarDisponivel, protegida: true },
    { metodo: 'POST', caminho: '/operadores/deslogar', handler: deslogar, protegida: true },
    { metodo: 'POST', caminho: '/operadores/mover', handler: mover, protegida: true },
    { metodo: 'POST', caminho: '/operadores/liberar', handler: liberar, protegida: true },
    { metodo: 'POST', caminho: '/operadores/equipes', handler: equipes, protegida: true },
    { metodo: 'POST', caminho: '/operadores/fixar', handler: fixar, protegida: true },
    { metodo: 'POST', caminho: '/operadores/desafixar', handler: desafixar, protegida: true },
    { metodo: 'GET', caminho: '/ura', handler: paginaUra },
    { metodo: 'POST', caminho: '/ura/cheia', handler: ligarUraCheia, protegida: true },
    { metodo: 'DELETE', caminho: '/ura/cheia', handler: desligarUraCheia, protegida: true },
    { metodo: 'POST', caminho: '/ura/cheia/sem-saida', handler: ligarSemSaida, protegida: true },
    { metodo: 'DELETE', caminho: '/ura/cheia/sem-saida', handler: desligarSemSaida, protegida: true },
    { metodo: 'POST', caminho: '/webhook', handler: webhook, protegida: true, prefixo: true },
    { metodo: 'POST', caminho: '/robos/manual', handler: robosManual, protegida: true },
    { metodo: 'PUT', caminho: '/robos/modo', handler: definirModoRobos, protegida: true },
    { metodo: 'PUT', caminho: '/robos/grupo', handler: definirGrupoRobos, protegida: true },
    { metodo: 'POST', caminho: '/robos/transferir-grupo', handler: transferirRobos, protegida: true },
    { metodo: 'POST', caminho: '/robos/automatico', handler: robosAutomatico, protegida: true },
    { metodo: 'POST', caminho: '/robos/por-livre', handler: robosPorLivre, protegida: true },
  ];
  return rotasDoPapel(rotas, { papel, repassarAosRobos, receberRetrato });
}

/** [NOVO] As rotas que são dos robôs (no de pessoas, repassadas ao benura-robos). */
const DOS_ROBOS = new Set(['/panico', '/robos/teto-do-mapa', '/robos/bloquear-desligamento', '/robos/manual', '/robos/modo', '/robos/grupo', '/robos/transferir-grupo', '/robos/automatico', '/robos/por-livre', '/risco/desligar', '/perfis/risco', '/alertas']);

/**
 * [NOVO] tudo: todas. robos: só as dos robôs, o encerrar da automação e o /interno/ura. pessoas: todas,
 * menos que as dos robôs vão ao benura-robos (a página /ura e quem chama o :3000 seguem funcionando).
 */
function rotasDoPapel(rotas, { papel, repassarAosRobos, receberRetrato }) {
  if (papel === 'robos') {
    return [
      ...rotas.filter((r) => r.caminho === '/health' || r.caminho === '/automacao/encerrar-robos' || DOS_ROBOS.has(r.caminho)),
      { metodo: 'POST', caminho: '/interno/ura', handler: receberRetrato, protegida: true, limiteCorpoBytes: 4 * 1024 * 1024 },
    ];
  }
  if (papel === 'pessoas' && repassarAosRobos) {
    return rotas.map((r) => (DOS_ROBOS.has(r.caminho) ? { ...r, handler: repassarAosRobos } : r));
  }
  return rotas;
}

module.exports = { criarRotasDoRodizio };
