'use strict';
/**
 * Serviço de roteamento — orquestra os casos de uso do dia:
 *
 *   executarCargaInicial()  → distribui vendedores com base nas vendas de ontem
 *                             (os fixos vão para a URA com ou sem venda)
 *   monitorarVendas()       → detecta vendas de hoje e sobe vendedores do Ativo à URA
 *   registrarVenda()        → mesmo gatilho, disparado por webhook
 *
 * Não conhece HTTP, Argus nem o formato da API do Carrossel: depende apenas
 * dos serviços injetados. É aqui que os dois sistemas se encontram: o
 * Carrossel identifica vendedores pelo nome e o DiretorioOperadores traduz
 * o nome para o ramal da Argus.
 */

const { Fila } = require('../domain/fila');
const { Resultado } = require('../integrations/argus/discadora.service');
const { resolverFixos } = require('../integrations/argus/fixos');
const { distribuirCargaInicial, deveSubirParaUra } = require('../domain/regras-roteamento');
const { estadoVazio } = require('../repositories/estado.repository');
const { formatarReais, paraNumero } = require('../utils/moeda');
const { deDiaBr, diaUtil, feriadoEm, ultimoDiaUtilAntes, SEM_EXTRAS } = require('../domain/calendario');

/** Máximo de re-tentativas de sincronização de um ramal com a discadora no dia. */
const MAX_TENTATIVAS_SYNC = 5;

class CargaInicialError extends Error {
  constructor(mensagem, cause) {
    super(mensagem, cause ? { cause } : undefined);
    this.name = 'CargaInicialError';
  }
}

/** Executa `fn`; qualquer falha adia a carga inicial (o agendador tenta de novo). */
async function adiarSeFalhar(fn) {
  try {
    return await fn();
  } catch (e) {
    throw new CargaInicialError(`Carga inicial adiada: ${e.message}`, e);
  }
}

/** Registro de um vendedor no estado do dia. */
const novoRegistro = (campos) => ({
  nome: null,
  equipe: 'Sem equipe',
  vendaOntem: null,
  fila: Fila.ATIVO,
  fixo: false,
  promovidoNoDia: false,
  vendaQueDisparou: null,
  sincronizado: false,
  tentativasSync: 0,
  ultimoResultado: null,
  atualizadoEm: null,
  ...campos,
});

function motivoDaCarga(fila, venda, fixo) {
  if (fixo) return `operador fixo na URA (vendeu ${formatarReais(venda)} ontem)`;
  return fila === Fila.URA ? `meta batida ontem (${formatarReais(venda)})` : `abaixo da meta ontem (${formatarReais(venda)})`;
}

/** "grupo anterior: 1, destino: 3" — só o que for informativo. */
const descreverGrupos = (anterior, destino) => [
  anterior != null ? `grupo anterior: ${anterior}` : null,
  destino != null && destino !== anterior ? `destino: ${destino}` : null,
].filter(Boolean).join(', ');

class RoteamentoService {
  /**
   * @param {object} deps
   * @param {import('../integrations/carrossel/carrossel.service').CarrosselService} deps.carrossel
   * @param {import('../integrations/argus/discadora.service').DiscadoraService} deps.discadora
   * @param {import('../repositories/estado.repository').EstadoRepository} deps.repositorio
   * @param {import('../integrations/argus/diretorio-operadores.service').DiretorioOperadores} deps.diretorio
   * @param {{ hoje(): string }} deps.relogio
   * @param {{ metaDiaria: number, fixosUra?: string[] }} deps.regras - fixosUra: ramais ou nomes
   * @param {object} deps.logger
   * @param {() => { ativa: boolean }} [deps.retencao] - [NOVO] "todos no Ativo" pelo painel: não sobe ninguém para a URA
   * @param {() => (ramal: string) => 'ativo'|'ura'|null} [deps.travas] - [NOVO] quem a supervisão travou à mão pelo painel
   * @param {{ eh(ramal: string): boolean }} [deps.contasSupervisores] - [NOVO] contas de supervisores (não sobem)
   */
  constructor({ carrossel, discadora, repositorio, diretorio, relogio, regras, logger, retencao = () => ({ ativa: false }),
    travas = () => () => null, contasSupervisores = null }) {
    this.retencao = retencao;
    this.contasSupervisores = contasSupervisores;
    this.travas = travas;
    /** Ramais já avisados como retidos no Ativo (avisa uma vez por ramal). */
    this.retidosAvisados = new Set();
    this.carrossel = carrossel;
    this.discadora = discadora;
    this.repositorio = repositorio;
    this.diretorio = diretorio;
    /** Nomes sem ramal já avisados (evita repetir o aviso a cada ciclo). */
    this.semRamalAvisados = new Set();
    this.relogio = relogio;
    this.regras = regras;
    this.log = logger;
    this.estado = estadoVazio();
    this.trava = Promise.resolve();
    this.ultimoMonitoramento = null;
    /** Dia em que os fixos já foram para a URA com a carga adiada. */
    this.fixosPosicionadosEm = null;
  }

  /** Carrega o estado persistido. */
  inicializar() {
    this.estado = this.repositorio.carregar();
    return this;
  }

  cargaInicialFeitaHoje() {
    return this.estado.data === this.relogio.hoje();
  }

  /**
   * Garante que operações que alteram o estado rodem uma de cada vez
   * (monitoramento, webhook e recarga manual podem coincidir).
   */
  exclusivo(fn) {
    const execucao = this.trava.then(fn, fn);
    this.trava = execucao.catch(() => {});
    return execucao;
  }

  // ───────────────────────────── Carga inicial ─────────────────────────────

  /**
   * Distribui os vendedores entre URA e Ativo com base nas vendas do dia útil
   * anterior ("ontem" no Carrossel).
   *
   * Se o Carrossel estiver indisponível, lança `CargaInicialError` e NÃO marca
   * o dia como processado — o agendador tenta de novo no próximo ciclo.
   *
   * @returns {Promise<{ ura: number, ativo: number, falhas: number }>}
   * @throws {CargaInicialError}
   */
  executarCargaInicial() {
    return this.exclusivo(async () => {
      try {
        const r = await this.cargaInicial();
        this.cargaAdiada = null;
        return r;
      } catch (e) {
        // [NOVO] O motivo vai para o painel ("carga do dia adiada: ...")
        if (e instanceof CargaInicialError) this.cargaAdiada = e.message;
        throw e;
      }
    });
  }

  async cargaInicial() {
    const vendasOntem = await this.buscarVendasOntemOuPosicionarFixos();
    const vendedores = await this.montarUniversoOuAdiar(vendasOntem.vendedores);

    this.log.info(`Carga inicial: vendas de ${vendasOntem.diaOntem || 'ontem (dia útil anterior)'}, `
      + `meta ${formatarReais(this.regras.metaDiaria)}, extração do Carrossel: ${vendasOntem.ultimaExtracao}.`);

    const { ura, ativo } = distribuirCargaInicial(vendedores, this.regras.metaDiaria);
    const fixos = ura.filter((v) => v.fixo).length;
    this.log.info(`${vendedores.length} vendedor(es): ${ura.length} → URA${fixos ? ` (${fixos} fixo(s))` : ''}, ${ativo.length} → Ativo.`);

    const { estado, falhas } = await this.aplicarDistribuicao(ura, ativo);
    // Carrossel e esteira colada usam critérios diferentes: registra de onde veio a carga.
    estado.carga = { fonte: vendasOntem.fonte || 'carrossel', diaAnterior: vendasOntem.diaOntem, extracao: vendasOntem.ultimaExtracao };
    this.estado = estado;
    await this.repositorio.salvar(this.estado);

    this.log.info(`Carga inicial concluída: URA=${ura.length} Ativo=${ativo.length} falhas=${falhas}.`);
    return { ura: ura.length, ativo: ativo.length, falhas };
  }

  /** Sem as vendas de ontem a carga é adiada, mas os fixos não dependem delas. */
  async buscarVendasOntemOuPosicionarFixos() {
    try {
      return await this.buscarVendasOntem();
    } catch (e) {
      await this.posicionarFixosSemCarga();
      throw e;
    }
  }

  /**
   * Carga adiada (Carrossel fora, sem esteira colada): os fixos vão para a
   * URA assim mesmo, uma vez por dia. A carga, quando sair, confirma.
   */
  async posicionarFixosSemCarga() {
    const hoje = this.relogio.hoje();
    if (!this.temFixos() || this.fixosPosicionadosEm === hoje) return;
    try {
      await this.diretorio.atualizar({ forcar: true });
      for (const ramal of this.ramaisFixos()) {
        const registro = novoRegistro({ nome: this.nomeDoRamal(ramal), fila: Fila.URA, fixo: true });
        await this.sincronizar(ramal, registro, 'operador fixo na URA (carga do dia adiada)');
      }
      this.fixosPosicionadosEm = hoje;
    } catch (e) {
      this.log.erro(`Operadores fixos não posicionados: ${e.message}. Nova tentativa no próximo ciclo.`);
    }
  }

  /**
   * Ramais dos fixos na URA: OPERADORES_FIXOS_URA (ramais ou nomes) e a equipe
   * de cada supervisor de EQUIPES_FIXAS_URA. Quem não for encontrado fica de
   * fora, com um aviso.
   * @returns {Set<string>}
   */
  ramaisFixos() {
    const { ramais, faltando } = resolverFixos(this.diretorio, this.regras);
    for (const { item, onde, motivo } of faltando) this.avisarFixoNaoEncontrado(item, onde, motivo);
    return ramais;
  }

  /** Aviso uma vez por item (a carga e o ciclo dos fixos repetem a resolução). */
  avisarFixoNaoEncontrado(item, onde, motivo) {
    const chave = `fixo:${onde}:${item}`;
    if (this.semRamalAvisados.has(chave)) return;
    this.semRamalAvisados.add(chave);
    this.log.aviso(`${onde}: "${item}" ${motivo}. Fica fora dos fixos.`);
  }

  temFixos() {
    return Boolean(this.regras.fixosUra?.length || this.regras.equipesFixasUra?.length
      || Object.values(this.regras.fixosDoPainel?.() ?? {}).some((f) => f.fixo));
  }

  nomeDoRamal(ramal) {
    return this.diretorio.operadorPorRamal(ramal)?.nome || `Ramal ${ramal}`;
  }

  async buscarVendasOntem() {
    const vendas = await adiarSeFalhar(() => this.carrossel.listarVendas('ontem', { permitirFallback: false }));
    // O dia útil anterior sempre tem vendas; lista vazia indica relatórios
    // ausentes no Carrossel (scraper falhou), não um dia sem vendas.
    if (vendas.vendedores.length === 0) {
      throw new CargaInicialError('Carga inicial adiada: o Carrossel não retornou vendas do dia anterior.');
    }
    // [NOVO] Da esteira colada, o dia anterior é o último dia trabalhado (sábado/domingo também): vale.
    if (vendas.fonte !== 'esteira') this.exigirDiaUtil(vendas.diaOntem);
    return vendas;
  }

  /**
   * [NOVO] O "dia anterior" vem pronto do Carrossel. Se ele mandar um feriado ou fim de semana (ex.: 02/11,
   * Finados), quase ninguém vendeu e todos iriam para o Ativo: adia e diz o que fazer.
   */
  exigirDiaUtil(diaOntem) {
    const dia = deDiaBr(diaOntem);
    const extras = this.regras.feriadosExtras ?? SEM_EXTRAS;
    if (!dia || diaUtil(dia, extras)) return;
    const curto = (iso) => iso.split('-').reverse().slice(0, 2).join('/');
    const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
    const motivo = feriadoEm(dia, extras) ?? (semana === 6 ? 'sábado' : 'domingo');
    const util = curto(ultimoDiaUtilAntes(this.relogio.hoje(), extras));
    throw new CargaInicialError(`Carga do dia adiada: o Carrossel mandou ${curto(dia)} (${motivo}) como dia anterior, e não é dia útil. `
      + `Cole a esteira do dia útil (${util}) em /manual; a carga sai no próximo ciclo. Os fixos já estão na URA.`);
  }

  async montarUniversoOuAdiar(vendasOntem) {
    const vendedores = await adiarSeFalhar(() => this.montarUniversoDoDia(vendasOntem));
    if (vendedores.length === 0) throw new CargaInicialError('Carga inicial adiada: nenhum vendedor identificado na Argus.');
    return vendedores;
  }

  /** Cria o estado do dia e leva cada decisão para a discadora. */
  async aplicarDistribuicao(ura, ativo) {
    const estado = { ...estadoVazio(), data: this.relogio.hoje() };
    const decisoes = [...ura.map((v) => [v, Fila.URA]), ...ativo.map((v) => [v, Fila.ATIVO])];
    let falhas = 0;

    for (const [v, fila] of decisoes) {
      const registro = novoRegistro({ nome: v.nome, equipe: v.equipe, vendaOntem: v.totalVendas, fila, fixo: Boolean(v.fixo) });
      estado.vendedores[v.ramal] = registro;
      const sincronizado = await this.sincronizar(v.ramal, registro, motivoDaCarga(fila, v.totalVendas, v.fixo));
      if (!sincronizado) falhas++;
    }
    return { estado, falhas };
  }

  /**
   * Universo da carga: todos os operadores que estão na URA ou no Ativo hoje
   * (pela Argus), mais as exceções do arquivo de ramais e os fixos. Como o
   * Carrossel só lista quem vendeu, quem não aparece nele vendeu R$ 0.
   */
  async montarUniversoDoDia(vendasOntem) {
    await this.diretorio.atualizar({ forcar: true });
    const porRamal = new Map(this.resolverRamais(vendasOntem).map((v) => [v.ramal, v]));

    const candidatos = [...this.diretorio.vendedoresGerenciados(), ...this.diretorio.listarExcecoesRamal()];
    for (const c of candidatos) {
      if (porRamal.has(c.ramal)) continue;
      porRamal.set(c.ramal, { nome: c.nome, chave: c.chave, equipe: 'Sem venda ontem', totalVendas: 0, ramal: c.ramal });
    }

    const fixos = this.ramaisFixos();
    for (const ramal of fixos) {
      if (!porRamal.has(ramal)) porRamal.set(ramal, { nome: this.nomeDoRamal(ramal), equipe: 'Sem venda ontem', totalVendas: 0, ramal });
    }
    return [...porRamal.values()].map((v) => ({ ...v, fixo: fixos.has(v.ramal) }));
  }

  /**
   * Associa o ramal da Argus a cada vendedor do Carrossel (pelo nome).
   * Quem não for encontrado é ignorado, com um aviso por nome.
   */
  resolverRamais(vendedores) {
    const resolvidos = [];
    for (const v of vendedores) {
      const ramal = this.diretorio.ramalPorNome(v.nome);
      if (!ramal) {
        this.avisarSemRamal(v);
        continue;
      }
      resolvidos.push({ ...v, ramal });
    }
    return resolvidos;
  }

  avisarSemRamal(v, onde = 'no Carrossel') {
    if (this.semRamalAvisados.has(v.chave)) return;
    this.semRamalAvisados.add(v.chave);
    this.log.aviso(`"${v.nome}" está ${onde} mas não foi encontrado(a) entre os operadores `
      + 'ativos da Argus; será ignorado(a). Se o nome for diferente na Argus, use o ramal ou o arquivo de exceções de ramal.');
  }

  // ───────────────────────────── Monitoramento ─────────────────────────────

  /**
   * Um ciclo de monitoramento: consulta as vendas de hoje (uma requisição para
   * todos os vendedores) e aplica o gatilho de mudança.
   *
   * @returns {Promise<{ promovidos: number, ignorado?: string }>}
   */
  monitorarVendas() {
    return this.exclusivo(() => this.cicloDeMonitoramento());
  }

  async cicloDeMonitoramento() {
    if (!this.cargaInicialFeitaHoje()) return { promovidos: 0, ignorado: 'carga inicial pendente' };

    await this.reprocessarPendentes();

    const { vendedores: vendasHoje, origem, fonte = 'carrossel' } = await this.carrossel.listarVendas('hoje');
    await this.diretorio.atualizar();

    let promovidos = 0;
    for (const v of this.resolverRamais(vendasHoje)) {
      const promovido = await this.aplicarGatilho(v.ramal, v.totalVendas, {
        nome: v.nome, equipe: v.equipe, origem: origem === 'fallback' ? `${fonte}, cache` : fonte,
      });
      if (promovido) promovidos++;
    }

    this.ultimoMonitoramento = new Date().toISOString();
    if (promovidos) await this.repositorio.salvar(this.estado);
    return { promovidos };
  }

  /**
   * Registra uma venda recebida por webhook. [NOVO] O `valor` é o total do dia do vendedor:
   * sobe para a URA só se passar da meta (o mesmo gatilho do monitoramento).
   *
   * @param {{ ramal: string|number, valor: number|string, vendedor?: string }} venda
   * @returns {Promise<{ aceito: boolean, promovido: boolean, motivo?: string }>}
   */
  registrarVenda({ ramal, valor, vendedor }) {
    const r = String(ramal ?? '').trim();
    const v = paraNumero(valor);
    if (!r || v <= 0) return Promise.resolve({ aceito: false, promovido: false, motivo: 'ramal ou valor inválido' });

    return this.exclusivo(() => this.processarVenda(r, v, vendedor));
  }

  async processarVenda(ramal, valor, vendedor) {
    if (!this.cargaInicialFeitaHoje()) return { aceito: false, promovido: false, motivo: 'carga inicial pendente' };

    const promovido = await this.aplicarGatilho(ramal, valor, { nome: vendedor, origem: 'webhook' });
    if (promovido) await this.repositorio.salvar(this.estado);
    return { aceito: true, promovido };
  }

  // ───────────────────────────── Internos ─────────────────────────────

  /**
   * Aplica o gatilho de mudança a um vendedor.
   * @returns {Promise<boolean>} true se o vendedor foi promovido à URA
   */
  async aplicarGatilho(ramal, vendaHoje, { nome, equipe, origem }) {
    const registro = this.estado.vendedores[ramal] ?? this.registrarNovoVendedor(ramal, { nome, equipe });
    // [NOVO] Fixo que passa da meta: entra em "Bateram a meta hoje" no painel, sem mover ninguém (já é da
    // URA; se a supervisão o segurou no Ativo, continua lá).
    if (registro.fixo && !registro.promovidoNoDia && vendaHoje > this.regras.metaDiaria) {
      this.log.info(`${registro.nome} (ramal ${ramal}, fixo) passou da meta hoje: ${formatarReais(vendaHoje)} [${origem}]. Entra na venda do dia, sem mover.`);
      Object.assign(registro, { promovidoNoDia: true, promovidoEm: new Date().toISOString(), vendaQueDisparou: vendaHoje, fonteDaVenda: origem });
      return true;
    }
    if (!deveSubirParaUra(registro.fila, vendaHoje, this.regras.metaDiaria)) return false;

    this.log.info(`Gatilho: ${registro.nome} (ramal ${ramal}) passou da meta hoje: ${formatarReais(vendaHoje)} [${origem}]. Ativo → URA.`);
    Object.assign(registro, {
      fila: Fila.URA, promovidoNoDia: true, promovidoEm: new Date().toISOString(), vendaQueDisparou: vendaHoje, fonteDaVenda: origem, sincronizado: false, tentativasSync: 0,
    });
    await this.sincronizar(ramal, registro, `meta batida hoje (${formatarReais(vendaHoje)})`);
    return true;
  }

  /**
   * Vendedor que não estava na carga inicial (ex.: contratado hoje). Entra
   * como Ativo, mas não é movido: fica onde está até vender.
   */
  registrarNovoVendedor(ramal, { nome, equipe }) {
    const registro = novoRegistro({
      nome: nome || `Ramal ${ramal}`,
      equipe: equipe || 'Sem equipe',
      sincronizado: true,
      ultimoResultado: 'NAO_GERENCIADO',
      atualizadoEm: new Date().toISOString(),
    });
    this.estado.vendedores[ramal] = registro;
    this.log.info(`Novo vendedor no Carrossel: ${registro.nome} (ramal ${ramal}).`);
    return registro;
  }

  /**
   * Leva a decisão registrada (`registro.fila`) para a discadora.
   * @returns {Promise<boolean>} true se a discadora ficou consistente com a decisão
   */
  async sincronizar(ramal, registro, motivo) {
    // "Todos no Ativo" pelo painel: a decisão fica registrada (fila URA) e pendente, sem gastar
    // tentativa; quando retomarem o rodízio, o reprocessamento (ou o próprio rodízio) a leva à URA.
    // Os fixos continuam indo para a URA.
    const retido = this.motivoDeRetencao(ramal, registro);
    if (retido) {
      Object.assign(registro, { sincronizado: false, ultimoResultado: retido.resultado, atualizadoEm: new Date().toISOString() });
      if (!this.retidosAvisados.has(ramal)) {
        this.retidosAvisados.add(ramal);
        this.log.info(`${registro.nome} (ramal ${ramal}) → ${registro.fila} registrado (${motivo}), mas ${retido.texto}.`);
      }
      return false;
    }
    this.retidosAvisados.delete(ramal);
    const r = await this.discadora.moverPara(ramal, registro.fila);
    Object.assign(registro, {
      tentativasSync: (registro.tentativasSync || 0) + 1,
      ultimoResultado: r.resultado,
      grupoDestino: r.grupoDestino ?? null,
      atualizadoEm: new Date().toISOString(),
      sincronizado: r.resultado !== Resultado.FALHA,
    });
    // De onde veio quem subiu para a URA: o rodízio devolve para lá se não achar o grupo do supervisor.
    if (registro.fila === Fila.URA && r.resultado === Resultado.TRANSFERIDO && r.grupoAnterior != null) {
      registro.grupoAtivoAnterior = r.grupoAnterior;
    }
    this.logarSincronizacao(ramal, registro, motivo, r);
    return registro.sincronizado;
  }

  /**
   * [NOVO] O painel segura a pessoa onde está: "todos no Ativo" (fixos sobem) ou a trava
   * manual de quem a supervisão mexeu à mão (vale até para fixo, até liberarem).
   * @returns {{ resultado: string, texto: string }|null}
   */
  motivoDeRetencao(ramal, registro) {
    const travadoEm = this.travas()(ramal);
    if (travadoEm && travadoEm.toUpperCase() !== registro.fila) {
      return travadoEm === 'ativo'
        ? { resultado: 'RETIDO_NO_ATIVO', texto: 'fica no Ativo: travado à mão pelo painel até liberarem' }
        : { resultado: 'RETIDO_NA_URA', texto: 'fica na URA: travado à mão pelo painel até liberarem' };
    }
    // [NOVO] Virou fixo pelo painel depois da carga: uma ida ao Ativo ainda pendente não o tira da URA.
    if (registro.fila === Fila.ATIVO && !travadoEm && this.regras.fixosDoPainel?.()[ramal]?.fixo) {
      return { resultado: 'RETIDO_NA_URA', texto: 'fica na URA: fixo pelo painel' };
    }
    // [NOVO] Conta operacional de supervisor: não sobe nem com venda, meta ou fixa (só travada à mão na URA).
    if (registro.fila === Fila.URA && !travadoEm && this.contasSupervisores?.eh(ramal)) {
      return { resultado: 'RETIDO_NO_ATIVO', texto: 'fica no Ativo: conta de supervisor não vai para a URA' };
    }
    if (registro.fila === Fila.URA && !registro.fixo && this.retencao().ativa) {
      return { resultado: 'RETIDO_NO_ATIVO', texto: 'fica no Ativo: rodízio pausado pelo painel até retomarem' };
    }
    return null;
  }

  logarSincronizacao(ramal, registro, motivo, { resultado, grupoAnterior, grupoDestino, erro }) {
    const quem = `${registro.nome} (ramal ${ramal}) → ${registro.fila}`;
    if (resultado === Resultado.FALHA) return this.log.erro(`✗ ${quem} falhou: ${erro}. Será re-tentado.`);
    if (resultado === Resultado.SEM_GRUPO_ATIVO) {
      return this.log.aviso(`⚠ ${quem}: grupo do supervisor não identificado; mantido onde está.`);
    }

    const grupos = descreverGrupos(grupoAnterior, grupoDestino);
    return this.log.info(`✓ ${quem}: ${resultado} — ${motivo}${grupos ? ` (${grupos})` : ''}`);
  }

  /** Re-tenta transferências que falharam, até MAX_TENTATIVAS_SYNC por dia. */
  async reprocessarPendentes() {
    const pendentes = Object.entries(this.estado.vendedores)
      .filter(([, r]) => !r.sincronizado && (r.tentativasSync || 0) < MAX_TENTATIVAS_SYNC);
    if (!pendentes.length) return;
    // Retidos pelo painel (todos no Ativo ou trava manual): nada a re-tentar até retomarem ou liberarem.
    if (pendentes.every(([ramal, r]) => this.motivoDeRetencao(ramal, r))) return;

    this.log.info(`Re-tentando ${pendentes.length} transferência(s) pendente(s).`);
    for (const [ramal, registro] of pendentes) {
      await this.sincronizar(ramal, registro, 'nova tentativa');
      if (!registro.sincronizado && registro.tentativasSync >= MAX_TENTATIVAS_SYNC) {
        this.log.erro(`Ramal ${ramal}: desistindo após ${MAX_TENTATIVAS_SYNC} tentativas hoje. Verifique na Argus.`);
      }
    }
    await this.repositorio.salvar(this.estado);
  }

  /** Visão consolidada para o endpoint /status. */
  resumo() {
    const vendedores = Object.entries(this.estado.vendedores).map(([ramal, r]) => ({ ramal, ...r }));
    return {
      data: this.estado.data,
      cargaInicialFeita: this.cargaInicialFeitaHoje(),
      // [NOVO] por que a carga não saiu (ex.: o Carrossel mandou um feriado como dia anterior)
      cargaAdiada: this.cargaInicialFeitaHoje() ? null : (this.cargaAdiada ?? null),
      carga: this.estado.carga || null,
      meta: this.regras.metaDiaria,
      ultimoMonitoramento: this.ultimoMonitoramento,
      ura: vendedores.filter((v) => v.fila === Fila.URA),
      ativo: vendedores.filter((v) => v.fila === Fila.ATIVO),
      pendentes: vendedores.filter((v) => !v.sincronizado).map((v) => v.ramal),
    };
  }
}

module.exports = { RoteamentoService, CargaInicialError, MAX_TENTATIVAS_SYNC };
