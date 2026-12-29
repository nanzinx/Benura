'use strict';
/**
 * Configuração centralizada do Roteador de Vendas.
 *
 * Toda configuração vem de variáveis de ambiente (opcionalmente carregadas de
 * um arquivo .env via dotenv). Nenhum outro módulo lê `process.env` diretamente:
 * isso mantém o restante do código testável e independente do ambiente.
 */

const { lerFeriadosExtras } = require('../domain/calendario');
const os = require('os');
const path = require('path');
const { METRICAS } = require('../integrations/carrossel/carrossel.mapper');
const { lerJson } = require('../utils/arquivo-json');
const { CALCULO_PADRAO } = require('../domain/robos-por-taxa');

/**
 * Carrega o .env, a menos que BENURA_SEM_DOTENV=1 (usado pela simulação no PM2
 * para não misturar um .env de produção com a configuração simulada).
 * dotenv é opcional: se não estiver instalado, seguimos só com process.env.
 */
function carregarDotenv() {
  if (process.env.BENURA_SEM_DOTENV === '1') return;
  try {
    require('dotenv').config();
  } catch {
    /* dotenv ausente — sem problema */
  }
}
carregarDotenv();

// [NOVO] O que foi lido do ambiente na última carregarConfig (aba Serviços → "Configuração em uso").
const lidas = new Map();
const env = (nome, padrao = '') => {
  const v = process.env[nome];
  const doEnv = v !== undefined && v !== '';
  lidas.set(nome, { nome, valor: String(doEnv ? v : padrao), padrao: String(padrao), doEnv });
  return doEnv ? v : padrao;
};
const envNum = (nome, padrao) => {
  const n = Number(env(nome, padrao));
  return Number.isFinite(n) ? n : padrao;
};
const envBool = (nome, padrao = false) => {
  const v = env(nome, '');
  if (v === '') return padrao;
  return ['1', 'true', 'sim', 'yes'].includes(v.toLowerCase());
};
const semBarraFinal = (url) => url.replace(/\/+$/, '');
const envListaNum = (nome) => env(nome, '').split(',').map((x) => x.trim()).filter(Boolean).map(Number);
const envLista = (nome, padrao = '') => {
  const v = process.env[nome];
  const doEnv = v !== undefined;
  const str = doEnv ? v : padrao;
  lidas.set(nome, { nome, valor: String(str), padrao: String(padrao), doEnv: doEnv && v !== '' });
  return (str || '').split(',').map((x) => x.trim()).filter(Boolean);
};
const envListaTexto = (nome, padrao) => env(nome, padrao).toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);

/** Raiz do projeto: padrão dos arquivos do rodízio (mesmo lugar do argus-automacao.js original). */
const RAIZ = path.resolve(__dirname, '..', '..');

/**
 * Lê e valida a configuração.
 *
 * @param {object} [overrides] - Valores que sobrescrevem o ambiente (útil em testes).
 * @returns {Readonly<object>}
 */
function carregarConfig(overrides = {}) {
  lidas.clear();
  // [NOVO] DADOS_DIR: pasta dos arquivos de estado, travas, chaves e logs (no Docker, o volume /dados).
  // Sem ela, tudo fica onde sempre ficou: a raiz do projeto (e a pasta atual, para os da esteira).
  const DADOS = path.resolve(env('DADOS_DIR', RAIZ));
  const DADOS_CWD = env('DADOS_DIR') ? DADOS : process.cwd();
  // Botão "Modo simulação" do painel: grava aqui; vale junto com DRY_RUN (qualquer um dos dois liga).
  const arquivoSimulacao = env('SIMULACAO_FILE', path.join(DADOS, 'state-simulacao.json'));
  const cfg = {
    // --- API do Carrossel (repositório Carrosel-BenApi) ---
    carrossel: {
      // Ex.: http://servidor-do-carrossel:4115 (sem barra no final)
      baseUrl: semBarraFinal(env('CARROSSEL_API_URL', env('SITE_VENDAS_URL', ''))),
      rotaRanking: env('CARROSSEL_ROTA_RANKING', '/ranking/vendedores'),
      // Campo da linha "GERAL" usado como total vendido. vendaConcluida é o
      // mesmo que o Carrossel usa para a meta diária de R$ 50 mil.
      metrica: env('CARROSSEL_METRICA', 'vendaConcluida'),
      // /ranking/vendedores hoje é aberto; preencha se a API passar a exigir token.
      token: env('CARROSSEL_API_TOKEN', env('SITE_VENDAS_TOKEN', '')),
      headerAuth: env('CARROSSEL_HEADER_AUTH', 'Authorization'),
      esquemaAuth: env('CARROSSEL_ESQUEMA_AUTH', ''),
      timeoutMs: envNum('CARROSSEL_TIMEOUT_MS', 15_000),
      tentativas: envNum('CARROSSEL_TENTATIVAS', 3),
    },

    // Exceções opcionais. O ramal e o grupo de cada um vêm do /listarusuarios da Argus;
    // estes arquivos só corrigem casos que a descoberta automática não resolve.
    arquivoRamais: env('VENDEDORES_RAMAIS_FILE', path.join(DADOS_CWD, 'vendedores-ramais.json')),
    arquivoSupervisoresGrupos: env('SUPERVISORES_GRUPOS_FILE', path.join(DADOS_CWD, 'supervisores-grupos.json')),

    // --- Discadora Argus ---
    argus: {
      baseUrl: semBarraFinal(env('ARGUS_BASE', 'https://argus.app.br/apiargus/cmd')),
      // Comandos de mailing ficam em /apiargus/{hashSkill}/... (sem o /cmd).
      baseMailing: semBarraFinal(env('ARGUS_BASE_MAILING',
        semBarraFinal(env('ARGUS_BASE', 'https://argus.app.br/apiargus/cmd')).replace(/\/cmd$/, ''))),
      token: env('ARGUS_TOKEN'),
      grupoUraId: envNum('GRUPO_URA_ID', 2),
      // Grupos do Ativo (um por supervisor). Mesmo formato do argus-automacao.js.
      gruposAtivosIds: envListaNum('GRUPOS_ATIVOS_IDS').length
        ? envListaNum('GRUPOS_ATIVOS_IDS')
        : envListaNum('GRUPO_ATIVO_ID'),
      timeoutMs: envNum('ARGUS_TIMEOUT_MS', 5_000),
      tentativas: envNum('ARGUS_TENTATIVAS', 2),
      // Cache curto da lista de grupos: evita martelar a Argus a cada venda.
      cacheGruposMs: envNum('ARGUS_CACHE_GRUPOS_MS', 15_000),
      // Cache do diretório de usuários (/listarusuarios).
      cacheDiretorioMs: envNum('ARGUS_CACHE_DIRETORIO_MS', 5 * 60_000),
      dryRun: envBool('DRY_RUN') || lerJson(arquivoSimulacao).dados?.ligada === true,
      dryRunPeloEnv: envBool('DRY_RUN'),
      // Mover de grupo quem já está logado muda a lista na hora, mas a telefonia só troca
      // quando a pessoa fica livre, com atraso. [NOVO] Padrão: o BenURA só move (não loga nem
      // desloga ninguém). true: quem fica preso no grupo antigo é logado de novo (logaroperador).
      alinharLogin: envBool('ALINHAR_LOGIN_APOS_TRANSFERIR', true),
      esperaLoginMs: envNum('ALINHAR_LOGIN_ESPERA_MS', 1500),
      // A discadora troca o grupo sozinha quando a pessoa fica livre (com atraso):
      // só reloga quem continua no grupo antigo depois deste tempo.
      alinharAposMs: envNum('ALINHAR_LOGIN_APOS_MS', 30_000),
      // Pausa por limite (HTTP 429) compartilhada entre roteador, rodízio e rotinas.
      arquivoPausa: env('ARGUS_PAUSA_FILE', path.join(DADOS, 'argus-pausa.json')),
    },

    // --- Rodízio Ativo ↔ URA e robôs (argus-automacao.js) ---
    // Mesmos nomes de variável do script original, para o .env existente continuar valendo.
    rodizio: {
      grupoUraDefinido: env('GRUPO_URA_ID') !== '',
      // Grupos dos robôs da URA (hoje URA PORT 3). GRUPO_ROBOS_URA_ID (um só) continua aceito.
      gruposRobosIds: envListaNum('GRUPOS_ROBOS_URA_IDS').length
        ? envListaNum('GRUPOS_ROBOS_URA_IDS')
        : envListaNum('GRUPO_ROBOS_URA_ID').filter(Boolean),
      // [NOVO] Grupos dos robôs por nome (começo do nome, DTMF apenas). Padrão: URA PORT.
      gruposRobosNomes: envLista('GRUPOS_ROBOS_URA_NOMES', 'URA PORT'),
      // panico (padrão): a supervisão liga os robôs pelo painel; o BenURA só os desliga quando a URA
      // fica com 1 livre ou menos (interruptor na página /ura). automatico: o BenURA liga e desliga
      // os robôs proporcionalmente aos livres (regras abaixo).
      robosModo: env('ROBOS_MODO', 'panico').toLowerCase() === 'automatico' ? 'automatico' : 'panico',
      // [NOVO] Modo dos robôs escolhido no painel (automático, só pânico ou desligados); sem escolha, vale ROBOS_MODO.
      arquivoModoRobos: env('ROBOS_MODO_FILE', path.join(DADOS, 'state-robos-modo.json')),
      // [NOVO] Grupo de robôs da URA escolhido no painel (null para todos/automático, ou id específico).
      arquivoGrupoRobos: env('ROBOS_GRUPO_FILE', path.join(DADOS, 'state-robos-grupo.json')),
      arquivoPanico: env('RODIZIO_PANICO_FILE', path.join(DADOS, 'state-panico.json')),
      panicoPadrao: envBool('PANICO_PADRAO', true),
      // Pânico com 1 livre comum: os robôs só param quando ele está a isso de sair por ociosidade.
      panicoAntesDeSairMs: envNum('PANICO_ANTES_DE_SAIR_MS', 60_000),
      // Pânico com 1 fixo livre: desliga a metade dos robôs ligados a cada N s; livre há M min, os robôs seguem até ele atender.
      panicoFixoReduzirMs: envNum('PANICO_FIXO_REDUZIR_A_CADA_S', 60) * 1000,
      panicoFixoOciosoMs: envNum('PANICO_FIXO_OCIOSO_MIN', 3) * 60_000,
      // [NOVO] Status da URA escolhido no painel (manual: calma, normal ou agressiva; ou automático, pelo
      // termômetro com as faixas de src/config/uraThresholds.js). Calma: com 1 fixo livre, os robôs seguem.
      arquivoStatusUra: env('RODIZIO_STATUS_URA_FILE', path.join(DADOS, 'state-status-ura.json')),
      // Relatório do dia (painel): gravado para um reinício no mesmo dia continuar.
      arquivoEstatisticas: env('RODIZIO_ESTATISTICAS_FILE', path.join(DADOS, 'state-estatisticas-dia.json')),
      // [NOVO] Totais de cada dia (últimos 60), para comparar hoje com o dia anterior e a semana
      arquivoHistorico: env('RODIZIO_HISTORICO_FILE', path.join(DADOS, 'state-relatorio-historico.json')),
      // Robôs ligados por humano livre na URA (1 livre = 7 robôs, 2 = 14...). 0 livres = todos desligados.
      robosPorLivre: envNum('ROBOS_POR_LIVRE', 7),
      robosMaximo: envNum('ROBOS_MAXIMO', 0), // 0 = sem teto além do total de robôs
      // [NOVO] Modo automático: o status da URA (termômetro ou o escolhido no painel) pesa nos robôs por livre.
      // Calma (livres esperando muito) = mais robôs; agressiva (cliente esperando) = menos. Normal = 1.
      robosFatorCalma: envNum('ROBOS_FATOR_CALMA', 1.3),
      robosFatorAgressiva: envNum('ROBOS_FATOR_AGRESSIVA', 0.7),
      // Com 1 livre só na URA, no máximo estes robôs (dois clientes juntos = callback). 0 = sem teto.
      robosMaxComUmLivre: envNum('ROBOS_MAX_COM_1_LIVRE', 6),
      // [NOVO] Com 2 ou mais FIXOS livres, todos livres há isto (min), o teto do mapa não vale. 0 = o teto vale sempre.
      robosTetoOciosoMs: envNum('ROBOS_TETO_OCIOSO_MIN', 2) * 60_000,
      // [NOVO] URA com gente livre e nenhuma derivação: o teto do mapa sobe 10 robôs a cada isto (s). 0 = não sobe.
      robosTetoSubirMs: envNum('ROBOS_TETO_SUBIR_A_CADA_S', 30) * 1000,
      // [NOVO] Modo automático: robôs por livre pela taxa real de derivação dos últimos 30 min, com uma
      // espera alvo, um piso e um teto por status da URA (o teto também vale com 1 livre). Enquanto mede
      // (começo do dia) ou com ROBOS_CALCULO=fixo, vale a conta de antes (ROBOS_POR_LIVRE × ROBOS_FATOR_*).
      robosCalculo: env('ROBOS_CALCULO', 'taxa').toLowerCase() === 'fixo' ? 'fixo' : 'taxa',
      robosTaxa: {
        ...CALCULO_PADRAO,
        porStatus: Object.fromEntries(Object.entries(CALCULO_PADRAO.porStatus).map(([status, meta]) => {
          const S = status.toUpperCase();
          return [status, {
            esperaS: envNum(`ROBOS_ESPERA_ALVO_${S}_S`, meta.esperaS),
            min: envNum(`ROBOS_POR_LIVRE_MIN_${S}`, meta.min),
            max: envNum(`ROBOS_POR_LIVRE_MAX_${S}`, meta.max),
            todosComLivres: envNum(`ROBOS_TODOS_COM_LIVRES_${S}`, meta.todosComLivres),
            // [NOVO] robôs com 1 livre só (calma: 40), de uma vez. 0 = o teto de sempre (max).
            comUmLivre: envNum(`ROBOS_COM_1_LIVRE_${S}`, meta.comUmLivre),
          }];
        })),
      },
      // Cada callback (cliente desistiu da fila: webhook tipo 5) baixa um degrau de robôs
      // por livre, até o mínimo; sem callback por ROBOS_RECUPERAR_APOS_MIN, sobe um de volta.
      ajusteCallback: envBool('ROBOS_AJUSTE_CALLBACK', true),
      porLivreMinimo: envNum('ROBOS_POR_LIVRE_MINIMO', 4),
      // URA passiva (livres parados, robôs no alvo, ninguém atendendo por este tempo): sobe
      // ROBOS_AJUSTE_DEGRAU robôs por livre, até o máximo. O callback desce o mesmo degrau.
      porLivreMaximo: envNum('ROBOS_POR_LIVRE_MAXIMO', 15),
      degrauAjuste: envNum('ROBOS_AJUSTE_DEGRAU', 2),
      passivaMs: envNum('ROBOS_PASSIVA_APOS_MIN', 2) * 60_000,
      recuperarAposMs: envNum('ROBOS_RECUPERAR_APOS_MIN', 15) * 60_000,
      intervaloAjusteMs: envNum('ROBOS_AJUSTE_INTERVALO_S', 60) * 1000,
      // Ajuste gravado para um reinício no mesmo dia retomar o degrau em que estava.
      arquivoAjuste: env('RODIZIO_AJUSTE_FILE', path.join(DADOS, 'state-ajuste-robos.json')),
      // Vigia de callbacks: lê o relatório de ligações dos robôs a cada N s (só leitura) e grava o
      // raio-x de cada callback em logs/AAAA-MM-DD/callbacks.txt. Não depende do webhook. 0 = desligado.
      callbacksVerificarMs: envNum('CALLBACKS_VERIFICAR_SEG', 60) * 1000,
      // Perfis de clientes das bases da URA (telefone guardado só como HMAC) e alerta de cliente de
      // risco falando com um robô. Os perfis se alimentam do vigia de callbacks (CALLBACKS_VERIFICAR_SEG).
      perfis: {
        ativo: envBool('PERFIS_ATIVO', true),
        arquivo: env('PERFIS_FILE', path.join(DADOS, 'state-perfis-clientes.json')),
        arquivoHistorico: env('PERFIS_HISTORICO_FILE', path.join(DADOS, 'state-perfis-historico.json')),
        arquivoSegredo: env('PERFIS_SEGREDO_FILE', path.join(DADOS, 'perfis-segredo.key')),
        segredo: env('PERFIS_SEGREDO', ''),
        dias: envNum('PERFIS_DIAS', 30),
        // Cliente de risco: tantos callbacks (abandono em fila) ou atendeu o robô tantas vezes nos PERFIS_DIAS. 0 = não usa.
        minCallbacks: envNum('PERFIL_RISCO_CALLBACKS', 1),
        minAtendeu: envNum('PERFIL_RISCO_ATENDE', 3),
        vigiaMs: envNum('PERFIS_VIGIA_SEG', 10) * 1000,
        arquivoDesliga: env('RODIZIO_RISCO_FILE', path.join(DADOS, 'state-risco.json')),
        desligaPadrao: envBool('RISCO_DESLIGA_ROBOS', false),
      },
      // Campanha dos robôs para o relatório; vazio = a única campanha ativa.
      idCampanhaRobos: envNum('CAMPANHA_ROBOS_ID', 0),
      // Minutos ocioso (Livre) seguidos na URA antes de voltar ao Ativo. Atender zera a contagem.
      tempoNaUraMs: envNum('TEMPO_MIN', 2) * 60_000,
      // [NOVO] Com a URA cheia ligada, o limite de ociosidade é este (padrão 2 min).
      tempoNaUraCheiaMs: envNum('URA_CHEIA_TEMPO_MIN', 2) * 60_000,
      // [NOVO] Prioridade por tempo de casa (ramal menor = mais antigo): sobe primeiro, sai por
      // último e ganha este tanto a mais por posição antes de sair por ociosidade, até o máximo.
      prioridadeRamalPassoMs: envNum('PRIORIDADE_RAMAL_PASSO_S', 10) * 1000,
      prioridadeRamalMaxMs: envNum('PRIORIDADE_RAMAL_MAX_S', 60) * 1000,
      // A regra do ocioso vale sempre. Quando o último livre da URA está a este tempo de
      // sair, os robôs param de discar para os que estão em ligação terminarem antes. 0 = não prepara.
      // (SEGURAR_ULTIMO_LIVRE_MS, do .env antigo, não vale mais: era 90 s, demais com poucos na URA.)
      prepararSaidaMs: envNum('PREPARAR_SAIDA_ULTIMO_LIVRE_MS', 15_000),
      // [NOVO] URA calma com URA cheia: de URA_CHEIA_LIVRES_MIN a URA_CHEIA_LIVRES_MAX humanos livres. Faltando, sobem os
      // mais antigos (ramal menor) livres no Ativo; passando, voltam os livres há mais tempo.
      cheiaLimitarLivres: envBool('URA_CHEIA_LIMITAR_LIVRES', true),
      cheiaLivresMin: envNum('URA_CHEIA_LIVRES_MIN', 4),
      cheiaLivresMax: envNum('URA_CHEIA_LIVRES_MAX', 6),
      // Quem acabou de passar a telefonia para a URA (troca de grupo ou relogin) só conta
      // como livre para os robôs depois deste tempo (15/10: callback 37 s depois da troca).
      carenciaTrocaMs: envNum('CARENCIA_TROCA_GRUPO_MS', 60_000),
      // Movido que fica offline só volta ao Ativo se continuar offline por este tempo
      // (durante a troca ou um relogin o status pisca "deslogado").
      offlineVoltaAposMs: envNum('OFFLINE_VOLTA_APOS_MS', 60_000),
      // Só sobe do Ativo para a URA quem o roteador pôs na URA hoje (meta de ontem, venda
      // hoje ou fixo), lido do STATE_FILE do roteador. Sem a lista do dia, gira todos.
      soElegiveis: envBool('RODIZIO_SO_ELEGIVEIS', true),
      arquivoVendas: env('STATE_FILE', path.join(DADOS_CWD, 'state-vendas.json')),
      // Intervalo entre as consultas à Argus (Ativo e URA). 5 s evita o liga-desliga
      // de robôs a cada oscilação de status; o webhook de atendimento continua imediato.
      pollAtivoMs: envNum('POLL_ATIVO_MS', 5000),
      pollUraMs: envNum('POLL_URA_MS', 5000),
      // [NOVO] Tela "Operadores online": de quanto em quanto ler o status de quem está no Ativo e não
      // é elegível (os elegíveis o ciclo do Ativo já lê). 0 desliga.
      quadroOperadoresMs: envNum('QUADRO_OPERADORES_MS', 10_000),
      // URA em alerta: com 1 a LIVRES_ALERTA livres, o próximo atendimento pode deixar a URA
      // sem ninguém livre e os robôs ligados. Lê mais rápido até a situação passar
      // (dispensável quando o webhook tipo 1 está configurado, que desliga na hora).
      pollUraAlertaMs: envNum('POLL_URA_ALERTA_MS', 1000),
      livresAlerta: envNum('LIVRES_ALERTA', 2),
      refreshGruposMs: envNum('REFRESH_GRUPOS_MS', 30_000),
      reativarRobos: env('REATIVAR_ROBOS', 'true') !== 'false',
      // Espera desde a última redução para voltar a AUMENTAR (reduzir é sempre imediato).
      // 15 s amortece o sobe-e-desce de 7 em 7 quando um emprestado entra e sai da URA.
      minRobosDesligadosMs: envNum('MIN_ROBOS_OFF_MS', 15_000),
      // Como na operação manual: reduzir com gente livre só quando a queda dura isso
      // (ninguém livre continua desligando na hora) e religar em degraus.
      reduzirAposMs: envNum('ROBOS_REDUZIR_APOS_MS', 10_000),
      degrauSubida: envNum('ROBOS_DEGRAU', 7),
      intervaloSubidaMs: envNum('ROBOS_SUBIDA_INTERVALO_MS', 10_000),
      concorrencia: envNum('CONCORRENCIA', 20),
      carenciaWebhookMs: envNum('WEBHOOK_GRACE_MS', 1500),
      // [NOVO] Quem estava logado só vira offline depois de 2 leituras "não logado" seguidas, com pelo
      // menos isto entre a primeira e a última (a Argus às vezes responde "não logado" para quem está
      // livre, por um instante). 0 = na primeira leitura, como antes.
      offlineConfirmarMs: envNum('OFFLINE_CONFIRMAR_MS', 10_000),
      descricoesStatus: {
        livres: envListaTexto('STATUS_LIVRE', 'livre,disponivel'),
        atendimento: envListaTexto('STATUS_ATENDIMENTO', 'atendimento,em atendimento,falando,conversa'),
        // Robô desligado: a Argus responde sucesso com status "Deslogado".
        offline: envListaTexto('STATUS_OFFLINE', 'deslogado,offline,desconectado'),
      },
      // Nomes próprios para não colidir com o roteador (que usa PORT e STATE_FILE).
      porta: envNum('RODIZIO_PORT', 3000),
      arquivoEstado: env('RODIZIO_STATE_FILE', path.join(DADOS, 'state.json')),
      arquivoTrava: env('RODIZIO_LOCK_FILE', path.join(DADOS, 'argus.lock')),
      // URA cheia (GET /ura): ligada pela supervisão, vale até desligar ou virar o dia.
      arquivoUraCheia: env('RODIZIO_URA_CHEIA_FILE', path.join(DADOS, 'state-ura-cheia.json')),
      // [NOVO] Botão "Regra do fixo" do painel (elegíveis do dia na URA de vez): vale até alguém trocar.
      arquivoRegraDoFixo: env('RODIZIO_REGRA_DO_FIXO_FILE', path.join(DADOS, 'state-regra-do-fixo.json')),
      // [NOVO] Botão "Teto do mapa" do painel (o automático não liga mais robôs que o teto do mapa de risco).
      arquivoTetoDoMapa: env('ROBOS_TETO_DO_MAPA_FILE', path.join(DADOS, 'state-teto-do-mapa.json')),
      tetoDoMapaPadrao: envBool('ROBOS_TETO_DO_MAPA', true),
      // [NOVO] Botão "Bloquear desligamento de robôs em atendimento": nenhum robô em ligação é deslogado
      // (a Argus avisou que derrubar ligação afeta a reputação). Desligado = como antes (emergência derruba).
      arquivoBloqueioEmLigacao: env('ROBOS_BLOQUEIO_EM_LIGACAO_FILE', path.join(DADOS, 'state-bloqueio-em-ligacao.json')),
      bloqueioEmLigacaoPadrao: envBool('ROBOS_BLOQUEAR_DESLIGAR_EM_LIGACAO', false),
      // [NOVO] O serviço dos robôs sem responder por isso: o de pessoas para os robôs parados (rede de segurança).
      robosSemRespostaMs: envNum('ROBOS_SEM_RESPOSTA_S', 30) * 1000,
    },

    // --- [NOVO] Robôs da URA num serviço próprio (robos.js / benura-robos) ---
    // O benura-rodizio cuida das pessoas e manda o retrato da URA para cá a cada ciclo; este cuida dos
    // robôs (pânico, modo, ajuste, cliente de risco, vigia de callbacks). false: tudo no benura-rodizio.
    robos: {
      servicoProprio: envBool('ROBOS_SERVICO_PROPRIO', true),
      porta: envNum('ROBOS_PORT', 3004),
      url: semBarraFinal(env('ROBOS_URL', `http://127.0.0.1:${envNum('ROBOS_PORT', 3004)}`)),
      arquivoTrava: env('ROBOS_LOCK_FILE', path.join(DADOS, 'robos.lock')),
      timeoutMs: envNum('ROBOS_TIMEOUT_MS', 2000),
    },

    // --- Regras de negócio ---
    regras: {
      metaDiaria: envNum('META_DIARIA', 50_000),
      // [NOVO] Além dos feriados nacionais (de lei, Carnaval e Corpus Christi, src/domain/calendario.js):
      // AAAA-MM-DD (só aquele dia) ou DD/MM (todo ano), separados por vírgula. Ex.: 2026-11-30, 25/01
      feriadosExtras: lerFeriadosExtras(env('FERIADOS_EXTRAS', '')),
      // Operadores fixos: começam o dia na URA com ou sem venda (ramais ou nomes, separados por vírgula).
      fixosUra: envLista('OPERADORES_FIXOS_URA', ''),
      // Equipes fixas: toda a equipe destes supervisores (nomes como na Argus) começa o dia
      // na URA, como os fixos. Ex.: EQUIPES_FIXAS_URA=ROBSON JUNIOR
      equipesFixasUra: envLista('EQUIPES_FIXAS_URA', ''),
      // Fora dos fixos mesmo estando numa equipe fixa (ramais ou nomes): ex. quem saiu da equipe
      // e ainda aparece com o supervisor antigo na Argus.
      foraDosFixosUra: envLista('FORA_DOS_FIXOS_URA', ''),
      // true (padrão): fixos e equipes fixas ficam na URA de vez, sem a regra do ocioso.
      // false: depois de subir, seguem o rodízio (ociosos vão ao Ativo e voltam ao atender lá).
      fixosPermanentesUra: envBool('FIXOS_PERMANENTES_URA', true),
      // [NOVO] "Regra do fixo" (padrão do botão no painel, aba URA e robôs): true = todos os elegíveis do dia
      // (meta de ontem, venda hoje acima da meta) ficam na URA de vez, como os fixos: sem a regra do ocioso,
      // sem o excesso da URA cheia e fora do "Alocar todos no Ativo"; livres no Ativo sobem sem precisar
      // atender lá. false (padrão): a regra do ocioso vale para eles. O botão do painel vale por cima disto.
      elegiveisPermanentesUra: envBool('ELEGIVEIS_PERMANENTES_URA', false),
      // [NOVO] Contas operacionais de supervisores (ex.: "Ariel Souza da Conceicao", supervisora "Ariel
      // Conceicao") não ficam na URA. Automático pelo nome; mais/menos ramais à mão.
      contasSupervisores: {
        automatico: envBool('CONTAS_SUPERVISORES_FORA_DA_URA', true),
        ramais: envLista('CONTAS_SUPERVISORES_RAMAIS', ''),
        exceto: envLista('CONTAS_SUPERVISORES_EXCETO', ''),
      },
      // Se true, vendedores que estão em um grupo diferente de URA/Ativo
      // (ex.: colocados manualmente em treinamento/supervisão) não são tocados.
      respeitarGruposExternos: envBool('RESPEITAR_GRUPOS_EXTERNOS', true),
    },

    // --- Agenda ---
    agenda: {
      pollVendasMs: envNum('POLL_VENDAS_MS', 60_000),
      horarioCarga: env('HORARIO_CARGA', '08:00'),
      horarioFim: env('HORARIO_FIM', '18:00'),
      fusoHorario: env('FUSO_HORARIO', 'America/Sao_Paulo'),
    },

    // --- Servidor HTTP ---
    http: {
      porta: envNum('PORT', 3001),
      // Protege /webhook/venda e /recarregar. Vazio = sem autenticação.
      tokenAdmin: env('WEBHOOK_TOKEN', ''),
      limiteCorpoBytes: envNum('HTTP_LIMITE_CORPO', 64 * 1024),
    },

    // --- Logs em arquivos de texto (logs/AAAA-MM-DD/<serviço>.txt, avisos.txt, callbacks.txt) ---
    logs: {
      arquivos: envBool('LOGS_ARQUIVOS', true),
      pasta: env('LOGS_DIR', path.join(DADOS, 'logs')),
      dias: envNum('LOGS_DIAS', 30), // pastas mais antigas são apagadas; 0 = guarda tudo
    },

    // Simula Carrossel e Argus em memória (desenvolvimento, sem rede).
    usarMock: envBool('USAR_MOCK'),
    debug: envBool('DEBUG'),
    arquivoEstado: env('STATE_FILE', path.join(DADOS_CWD, 'state-vendas.json')),
    // Uma instância só do roteador (PM2 e uma janela ao mesmo tempo transfeririam em dobro).
    arquivoTrava: env('ROTEADOR_LOCK_FILE', path.join(DADOS, 'roteador.lock')),
    // Esteira colada em GET /manual (redundância do Carrossel)
    arquivoEsteiraManual: env('ESTEIRA_MANUAL_FILE', path.join(DADOS_CWD, 'state-esteira-manual.json')),
  };

  // --- Atualizador da produção (atualizador.js) ---
  // Depois do objeto acima porque as URLs de saúde usam as portas dos serviços.
  cfg.atualizador = {
    diretorio: RAIZ,
    branch: env('ATUALIZADOR_BRANCH', 'main'),
    intervaloMs: envNum('ATUALIZADOR_INTERVALO_MS', 60_000),
    apps: envLista('ATUALIZADOR_APPS', `benura-roteador,benura-rodizio,${cfg.robos.servicoProprio ? 'benura-robos,' : ''}benura-rotinas,benura-painel`),
    healthUrls: envLista('ATUALIZADOR_HEALTH_URLS', [cfg.http.porta, cfg.rodizio.porta, ...(cfg.robos.servicoProprio ? [cfg.robos.porta] : []), envNum('ROTINAS_PORT', 3003)]
      .map((p) => `http://localhost:${p}/health`).join(',')),
    // [NOVO] o /health de cada app: com o componente desligado à mão, o deploy não espera por ele
    saudePorApp: {
      'benura-roteador': `http://localhost:${cfg.http.porta}/health`,
      'benura-rodizio': `http://localhost:${cfg.rodizio.porta}/health`,
      'benura-robos': `http://localhost:${cfg.robos.porta}/health`,
      'benura-rotinas': `http://localhost:${envNum('ROTINAS_PORT', 3003)}/health`,
    },
    healthTimeoutMs: envNum('ATUALIZADOR_HEALTH_TIMEOUT_MS', 30_000),
    porta: envNum('ATUALIZADOR_PORT', 3002),
    arquivoLog: env('ATUALIZADOR_LOG_FILE', path.join(DADOS, 'logs', 'deploy.jsonl')),
    arquivoTrava: env('ATUALIZADOR_LOCK_FILE', path.join(DADOS, 'atualizador.lock')),
  };

  // --- [NOVO] Webhook de transferências para clientes (docs/webhook-clientes.md) ---
  // Os clientes se cadastram por API no rodízio; o roteador lê o mesmo arquivo.
  cfg.webhooksClientes = {
    arquivo: env('WEBHOOKS_CLIENTES_FILE', path.join(DADOS, 'state-webhooks-clientes.json')),
  };

  // --- [NOVO] Liberados da URA (aba Relatórios do painel) ---
  // Todo dia, quem pode iniciar na URA (meta do dia anterior + fixos) e o comunicado do grupo.
  cfg.liberadosUra = {
    meta: envNum('LIBERADOS_URA_META', 50_000),
    fixos: env('LIBERADOS_URA_FIXOS', 'Stephanny, Jamily, Renato, Eduardo (CLT)'),
    horario: env('LIBERADOS_URA_HORARIO', '08:30'),
    // Dias com operação (0 = domingo … 6 = sábado): o "dia anterior" é o último deles; e é neles que gera.
    diasOperacao: env('LIBERADOS_URA_DIAS_OPERACAO', '1,2,3,4,5'),
    // Grupo do BenHub (desligado sem endereço): mesmo assim, só envia depois do clique e da confirmação no painel.
    webhook: { url: env('LIBERADOS_URA_WEBHOOK_URL', ''), token: env('LIBERADOS_URA_WEBHOOK_TOKEN', '') },
    arquivo: env('LIBERADOS_URA_FILE', path.join(DADOS, 'state-liberados-ura.json')),
    arquivoVendas: env('VENDAS_POR_DIA_FILE', path.join(DADOS, 'state-vendas-por-dia.json')),
  };

  // --- Notificações (avisos e resumos) ---
  cfg.notificacoes = {
    tipo: env('NOTIFICADOR', 'log'),
    arquivo: env('NOTIFICACOES_FILE', path.join(DADOS, 'logs', 'notificacoes.jsonl')),
    // [NOVO] NOTIFICADOR=webhook: POST { titulo, texto, nivel, origem, em } aqui (ex.: o BenHub), com o token
    webhook: {
      url: env('NOTIFICACOES_WEBHOOK_URL', ''),
      token: env('NOTIFICACOES_WEBHOOK_TOKEN', ''),
      timeoutMs: envNum('NOTIFICACOES_WEBHOOK_TIMEOUT_MS', 5000),
    },
    // [NOVO] Alertas da operação (0 desliga cada um): OPL dos últimos 15 min acima disto (segundos
    // por lead) e minutos de TOR na última hora (gente livre na URA com todos os robôs desligados).
    alertas: {
      oplSeg: envNum('ALERTA_OPL_SEG', 300),
      torMin: envNum('ALERTA_TOR_MIN', 10),
    },
  };

  // --- Rotinas diárias (rotinas.js / benura-rotinas) ---
  cfg.rotinas = {
    porta: envNum('ROTINAS_PORT', 3003),
    intervaloMs: envNum('ROTINAS_INTERVALO_MS', 60_000),
    arquivoTrava: env('ROTINAS_LOCK_FILE', path.join(DADOS, 'rotinas.lock')),
    arquivoEstado: env('ROTINAS_STATE_FILE', path.join(DADOS, 'state-rotinas.json')),
    fimExpediente: {
      ativo: envBool('FIM_EXPEDIENTE_ATIVO', true),
      // relatar = só avisa quem ficou logado; deslogar = também desconecta
      acao: env('FIM_EXPEDIENTE_ACAO', 'relatar'),
      margemMin: envNum('FIM_EXPEDIENTE_MARGEM_MIN', 10),
      ignorarRamais: envLista('FIM_EXPEDIENTE_IGNORAR_RAMAIS', ''),
      arquivoLog: env('FIM_EXPEDIENTE_LOG_FILE', path.join(DADOS, 'logs', 'fim-expediente.jsonl')),
    },
  };

  // --- Painel da supervisão (painel.js / benura-painel) ---
  // Uma página com os controles da URA, a esteira manual, a saúde dos serviços e o dia.
  // Fala com os outros serviços pelo localhost, levando o WEBHOOK_TOKEN: o navegador só vê a senha.
  const local = (porta) => `http://127.0.0.1:${porta}`;
  cfg.painel = {
    porta: envNum('PAINEL_PORT', 3010),
    // [NOVO] Cada pessoa entra com e-mail e senha (USUARIOS_FILE). A PAINEL_SENHA só vale enquanto
    // não houver nenhum usuário: é o acesso de emergência para criar o primeiro pelo painel.
    senha: env('PAINEL_SENHA', ''),
    arquivoUsuarios: env('USUARIOS_FILE', path.join(DADOS, 'state-usuarios.json')),
    segredo: env('PAINEL_SEGREDO', ''),
    arquivoSegredo: env('PAINEL_SEGREDO_FILE', path.join(DADOS, 'painel-segredo.key')),
    sessaoHoras: envNum('PAINEL_SESSAO_HORAS', 12),
    servicos: {
      roteador: semBarraFinal(env('PAINEL_ROTEADOR_URL', local(cfg.http.porta))),
      rodizio: semBarraFinal(env('PAINEL_RODIZIO_URL', local(cfg.rodizio.porta))),
      // [NOVO] com ROBOS_SERVICO_PROPRIO=false, os comandos dos robôs vão ao rodízio
      ...(cfg.robos.servicoProprio ? { robos: semBarraFinal(env('PAINEL_ROBOS_URL', local(cfg.robos.porta))) } : {}),
      rotinas: semBarraFinal(env('PAINEL_ROTINAS_URL', local(cfg.rotinas.porta))),
      atualizador: semBarraFinal(env('PAINEL_ATUALIZADOR_URL', local(cfg.atualizador.porta))),
    },
    timeoutMs: envNum('PAINEL_TIMEOUT_MS', 4000),
    // Página no Cloudflare Pages (functions/api repassa o /api para cá pelo túnel): o endereço
    // dela (ex.: https://benura.benconsig.com) e o segredo combinado com a Function.
    origensPermitidas: envLista('PAINEL_ORIGENS_PERMITIDAS', '').map(semBarraFinal),
    proxySegredo: env('PAINEL_PROXY_SEGREDO', ''),
    // [NOVO] Só estes IPs entram pelo túnel (a mesma lista do Pages). Vazio = sem bloqueio aqui.
    ipsPermitidos: env('BENURA_IPS_PERMITIDOS', ''),
    // [NOVO] Faixas IPv4 que contam como "este PC" para reconhecer o túnel. O docker-compose.yml põe a
    // rede do Docker (o túnel chega pelo gateway dela, não pelo 127.0.0.1). Fora do Docker, vazio.
    proxyLocal: env('PAINEL_PROXY_LOCAL', ''),
  };

  // --- [NOVO] Dois PCs (servidor e reserva): só um age de verdade na Argus ---
  // Quem age segura a trava (Pages Function functions/trava, base D1). Sem TRAVA_URL, tudo como antes.
  cfg.trava = {
    url: semBarraFinal(env('TRAVA_URL', '')),
    segredo: env('TRAVA_SEGREDO', ''),
    // Service token do Cloudflare Access, se o /trava ficar atrás do Access
    accessId: env('TRAVA_ACCESS_CLIENT_ID', ''),
    accessSegredo: env('TRAVA_ACCESS_CLIENT_SECRET', ''),
    nomePc: env('BENURA_NOME_PC', os.hostname()).trim().slice(0, 60),
    validadeMs: envNum('TRAVA_VALIDADE_MS', 120_000),
    renovarMs: envNum('TRAVA_RENOVAR_MS', 30_000),
    // O painel do outro PC, pela rede da empresa (copia os usuários e o estado do dia), e o segredo combinado
    parceiroUrl: semBarraFinal(env('TRAVA_PARCEIRO_URL', '')),
    segredoLocal: env('TRAVA_SEGREDO_LOCAL', ''),
    copiarMs: envNum('TRAVA_COPIAR_MS', 60_000),
  };

  // --- Botão "Desligar automação" do painel ---
  // Desligada: roteador, rodízio e rotinas param e, se subirem de novo, esperam sem tocar na Argus.
  cfg.automacao = {
    // [NOVO] Com a trava ligada e fora do DRY_RUN, os serviços só agem com a posse recente que o
    // painel grava a cada renovação; sem ela (painel caído, sem internet, trava com o outro PC), esperam.
    posse: {
      exigir: Boolean(cfg.trava.url) && !cfg.argus.dryRun,
      arquivo: env('POSSE_FILE', path.join(DADOS, 'state-posse.json')),
      maxMs: envNum('POSSE_MAX_MS', 90_000),
    },
    arquivo: env('AUTOMACAO_FILE', path.join(DADOS, 'state-automacao.json')),
    // Ao desligar: quanto esperar os robôs em ligação terminarem antes de derrubar os que sobrarem.
    esperaRobosMs: envNum('AUTOMACAO_ESPERA_ROBOS_MS', 90_000),
    intervaloMs: envNum('AUTOMACAO_VERIFICAR_MS', 5000),
    arquivoSimulacao,
    // [NOVO] "Alocar Todos no Ativo": todos ficam no Ativo (rodízio e roteador não sobem ninguém)
    // até "Retomar rodízio da URA". O rodízio grava, o roteador lê.
    arquivoRetencao: env('RETENCAO_ATIVO_FILE', path.join(DADOS, 'state-retencao-ativo.json')),
    // [NOVO] quem a supervisão mexeu à mão pelo painel: o rodízio e o roteador respeitam até liberar (ou virar o dia)
    // [NOVO] quem o painel tornou fixo na URA (ou tirou dos fixos): vale até alguém trocar
    arquivoFixosDoPainel: env('FIXOS_PAINEL_FILE', path.join(DADOS, 'state-fixos-painel.json')),
    arquivoTravas: env('TRAVAS_MANUAIS_FILE', path.join(DADOS, 'state-travas-manuais.json')),
    // [NOVO] Agenda: o painel desliga a automação a esta hora e religa àquela, de segunda a sexta
    // (vazio = sem agenda). Só religa o que ela mesma desligou.
    agenda: {
      desligarAs: env('AGENDA_DESLIGAR', '18:00'),
      religarAs: env('AGENDA_RELIGAR', '08:00'),
    },
  };

  // --- Retorno de quem desistiu da fila da URA (dentro do benura-rodizio) ---
  cfg.retornoFila = {
    ativo: envBool('RETORNO_FILA_ATIVO', false),
    skillHash: env('RETORNO_SKILL_HASH', ''),
    janelaHoras: envNum('RETORNO_JANELA_HORAS', 4),
    incluirForaHorario: envBool('RETORNO_INCLUIR_FORA_HORARIO', true),
    origem: env('RETORNO_ORIGEM', 'RETORNO_URA'),
    arquivoEstado: env('RETORNO_STATE_FILE', path.join(DADOS, 'state-retorno-fila.json')),
    arquivoLog: env('RETORNO_LOG_FILE', path.join(DADOS, 'logs', 'retorno-fila.jsonl')),
  };

  return Object.freeze(mesclarProfundo(cfg, overrides));
}

function mesclarProfundo(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof base[k] === 'object'
      ? mesclarProfundo(base[k], v)
      : v;
  }
  return out;
}

/**
 * Valida a configuração e retorna a lista de problemas encontrados.
 * Problemas fatais impedem a inicialização; avisos apenas são logados.
 *
 * @param {object} cfg
 * @param {{ escopo?: 'roteador'|'rodizio'|'robos'|'rotinas'|'atualizador'|'painel' }} [opcoes] - qual serviço está subindo
 * @returns {{ fatais: string[], avisos: string[] }}
 */
function validarConfig(cfg, { escopo = 'roteador' } = {}) {
  const fatais = [];
  const avisos = [];
  const horaValida = (h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h);

  if (!cfg.usarMock && !cfg.argus.token) fatais.push('ARGUS_TOKEN é obrigatório (ou use USAR_MOCK=1).');
  if (!cfg.usarMock && !cfg.carrossel.baseUrl) fatais.push('CARROSSEL_API_URL é obrigatório (ou use USAR_MOCK=1).');
  if (!METRICAS.includes(cfg.carrossel.metrica)) fatais.push(`CARROSSEL_METRICA inválida: "${cfg.carrossel.metrica}" (use ${METRICAS.join(', ')}).`);
  if (!cfg.argus.gruposAtivosIds.length || cfg.argus.gruposAtivosIds.some((id) => !Number.isInteger(id))) {
    fatais.push('GRUPOS_ATIVOS_IDS é obrigatório: IDs dos grupos do Ativo separados por vírgula (ex.: 3,5,7).');
  }
  if (cfg.argus.gruposAtivosIds.includes(cfg.argus.grupoUraId)) fatais.push('GRUPO_URA_ID não pode estar em GRUPOS_ATIVOS_IDS.');
  if (!horaValida(cfg.agenda.horarioCarga)) fatais.push(`HORARIO_CARGA inválido: "${cfg.agenda.horarioCarga}" (use HH:MM).`);
  if (!horaValida(cfg.agenda.horarioFim)) fatais.push(`HORARIO_FIM inválido: "${cfg.agenda.horarioFim}" (use HH:MM).`);
  if (cfg.liberadosUra && !horaValida(cfg.liberadosUra.horario)) fatais.push(`LIBERADOS_URA_HORARIO inválido: "${cfg.liberadosUra.horario}" (use HH:MM).`);
  if (cfg.liberadosUra && !(cfg.liberadosUra.meta > 0)) fatais.push('LIBERADOS_URA_META deve ser maior que zero.');
  if (cfg.regras.metaDiaria <= 0) fatais.push('META_DIARIA deve ser maior que zero.');
  if (cfg.agenda.pollVendasMs < 5_000) avisos.push('POLL_VENDAS_MS < 5s pode sobrecarregar a API do Carrossel.');
  if (!cfg.http.tokenAdmin) avisos.push('WEBHOOK_TOKEN vazio: /webhook/venda e /recarregar estão sem autenticação.');

  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: cfg.agenda.fusoHorario });
  } catch {
    fatais.push(`FUSO_HORARIO inválido: "${cfg.agenda.fusoHorario}".`);
  }

  if (escopo === 'rodizio' || escopo === 'robos') return validarRodizio(cfg); // [NOVO] o de robôs usa a mesma config
  if (escopo === 'atualizador') return validarAtualizador(cfg, fatais);
  if (escopo === 'rotinas') return validarRotinas(cfg, fatais);
  if (escopo === 'painel') return validarPainel(cfg);
  return { fatais, avisos };
}

/** Validação do painel: só precisa da senha (ele não fala com a Argus nem com o Carrossel). */
function validarPainel(cfg) {
  const fatais = [];
  const avisos = [];
  const senha = cfg.painel.senha || '';
  const t = cfg.trava;
  if (t.url && !t.segredo) avisos.push('TRAVA_URL sem TRAVA_SEGREDO: a trava dos dois PCs vai recusar o pedido.');
  const n = cfg.notificacoes;
  if (n.tipo === 'webhook' && !n.webhook.url) avisos.push('NOTIFICADOR=webhook sem NOTIFICACOES_WEBHOOK_URL: os avisos ficam só no log.');
  if (n.webhook.url && !/^https:\/\//.test(n.webhook.url)) avisos.push('NOTIFICACOES_WEBHOOK_URL sem https: o token iria aberto pela rede.');
  if (n.webhook.url && n.tipo !== 'webhook') avisos.push('NOTIFICACOES_WEBHOOK_URL preenchida, mas NOTIFICADOR não é "webhook": os avisos ficam só no log.');
  if (t.url && !/^https:\/\//.test(t.url)) avisos.push('TRAVA_URL: use o endereço https do Pages, ex.: https://benura.benconsig.com/trava');
  if (t.parceiroUrl && !t.segredoLocal) avisos.push('TRAVA_PARCEIRO_URL sem TRAVA_SEGREDO_LOCAL: os usuários e o estado do dia não são copiados do outro PC.');
  if (t.segredoLocal && t.segredoLocal.length < 32) avisos.push('TRAVA_SEGREDO_LOCAL curto demais: use 32 caracteres ou mais.');
  if (t.url && t.renovarMs * 2 >= t.validadeMs) avisos.push('TRAVA_RENOVAR_MS precisa ser menos da metade de TRAVA_VALIDADE_MS.');
  if (senha && senha.length < 8) avisos.push('PAINEL_SENHA curta demais (8 caracteres ou mais): não vale nem como acesso de emergência.');
  if (!cfg.http.tokenAdmin) avisos.push('WEBHOOK_TOKEN vazio: os serviços aceitam os comandos do painel (e de qualquer um na rede) sem token.');
  const { origensPermitidas, proxySegredo } = cfg.painel;
  if (origensPermitidas.length && !proxySegredo) avisos.push('PAINEL_ORIGENS_PERMITIDAS sem PAINEL_PROXY_SEGREDO: a página no Cloudflare Pages não consegue entrar (o túnel exige o segredo da Function).');
  if (proxySegredo && !origensPermitidas.length) avisos.push('PAINEL_PROXY_SEGREDO sem PAINEL_ORIGENS_PERMITIDAS: pela página no Cloudflare Pages, os comandos serão recusados (origem não permitida).');
  if (proxySegredo && proxySegredo.length < 32) avisos.push('PAINEL_PROXY_SEGREDO curto demais: use 32 caracteres ou mais (veja o .env.example).');
  if (origensPermitidas.some((o) => !/^https:\/\/[^/]+$/.test(o))) avisos.push('PAINEL_ORIGENS_PERMITIDAS: use endereços https sem caminho, ex.: https://benura.benconsig.com (os outros nunca batem com a página).');
  return { fatais, avisos };
}

/** Validação do rodízio: os grupos são obrigatórios e sem valor padrão (um erro aqui mexe na URA). */
function validarRodizio(cfg) {
  const fatais = [];
  const avisos = [];
  const { rodizio: r, argus: a } = cfg;

  if (!a.token) fatais.push('ARGUS_TOKEN é obrigatório.');
  if (!r.grupoUraDefinido) fatais.push('GRUPO_URA_ID é obrigatório.');
  const temRobos = (r.gruposRobosIds && r.gruposRobosIds.length > 0) || (r.gruposRobosNomes && r.gruposRobosNomes.length > 0);
  if (!temRobos) {
    fatais.push('GRUPOS_ROBOS_URA_IDS ou GRUPOS_ROBOS_URA_NOMES é obrigatório (grupos dos robôs da URA, ex.: 6 ou URA PORT).');
  } else if (r.gruposRobosIds.some((id) => !Number.isInteger(id))) {
    fatais.push('GRUPOS_ROBOS_URA_IDS deve conter apenas números inteiros.');
  }
  if (!(r.robosPorLivre >= 1)) fatais.push('ROBOS_POR_LIVRE deve ser 1 ou mais.');
  for (const [status, { esperaS, min, max, todosComLivres, comUmLivre }] of Object.entries(r.robosTaxa.porStatus)) {
    const S = status.toUpperCase();
    if (!(esperaS >= 10 && esperaS <= 600)) fatais.push(`ROBOS_ESPERA_ALVO_${S}_S deve ficar entre 10 e 600 segundos.`);
    if (!(min >= 1 && max >= min)) fatais.push(`ROBOS_POR_LIVRE_MIN_${S} (${min}) deve ser 1 ou mais e no máximo ROBOS_POR_LIVRE_MAX_${S} (${max}).`);
    if (!(todosComLivres >= 0)) fatais.push(`ROBOS_TODOS_COM_LIVRES_${S} deve ser 0 (nunca) ou mais.`);
    if (!(comUmLivre >= 0)) fatais.push(`ROBOS_COM_1_LIVRE_${S} deve ser 0 (a regra de sempre) ou mais.`);
  }
  if (!a.gruposAtivosIds.length) fatais.push('GRUPOS_ATIVOS_IDS é obrigatório (whitelist dos grupos do Ativo).');
  if (a.gruposAtivosIds.includes(a.grupoUraId)) fatais.push('GRUPO_URA_ID não pode estar em GRUPOS_ATIVOS_IDS.');
  if (r.gruposRobosIds.includes(a.grupoUraId)) fatais.push('GRUPOS_ROBOS_URA_IDS não pode conter o GRUPO_URA_ID.');
  if (r.tempoNaUraMs <= 0) fatais.push('TEMPO_MIN deve ser maior que zero.');
  if (!(r.cheiaLivresMin >= 1 && r.cheiaLivresMax >= r.cheiaLivresMin)) {
    fatais.push(`URA_CHEIA_LIVRES_MIN (${r.cheiaLivresMin}) deve ser 1 ou mais e no máximo URA_CHEIA_LIVRES_MAX (${r.cheiaLivresMax}).`);
  }
  if (!cfg.http.tokenAdmin) avisos.push('WEBHOOK_TOKEN vazio: o webhook do rodízio aceita chamadas sem autenticação.');
  if (cfg.retornoFila.ativo && !cfg.retornoFila.skillHash) {
    fatais.push('RETORNO_FILA_ATIVO=true exige RETORNO_SKILL_HASH (hash da skill que recebe os retornos; veja /listarskills).');
  }
  if (cfg.retornoFila.janelaHoras <= 0) fatais.push('RETORNO_JANELA_HORAS deve ser maior que zero.');
  avisos.push(...avisosDeEnvAntigo(r));
  return { fatais, avisos };
}

/**
 * O .env manda mais que o padrão: um .env feito com uma versão antiga anula
 * correções novas sem ninguém perceber. Avisa os valores que já causaram problema.
 */
function avisosDeEnvAntigo(r) {
  const avisos = [];
  const { atendimento, offline } = r.descricoesStatus;
  if (r.pollUraMs < 2000) avisos.push(`POLL_URA_MS=${r.pollUraMs} é de uma versão antiga e faz os robôs oscilarem. Use 5000 (ou apague a linha do .env).`);
  if (r.pollAtivoMs < 2000) avisos.push(`POLL_ATIVO_MS=${r.pollAtivoMs} é de uma versão antiga. Use 5000 (ou apague a linha do .env).`);
  if (r.minRobosDesligadosMs < 10_000) avisos.push(`MIN_ROBOS_OFF_MS=${r.minRobosDesligadosMs} deixa os robôs subirem e descerem a cada oscilação. Use 15000 (ou apague a linha do .env).`);
  if (!atendimento.includes('atendimento')) avisos.push('STATUS_ATENDIMENTO não tem "atendimento", o texto que a Argus usa: quem está em ligação pode ser devolvido ao Ativo. Apague a linha do .env.');
  if (!offline.includes('deslogado')) avisos.push('STATUS_OFFLINE não tem "deslogado", o texto que a Argus usa para robô desligado. Apague a linha do .env.');
  return avisos;
}

/** Validação das rotinas diárias. */
function validarRotinas(cfg, fataisGerais) {
  const fatais = fataisGerais.filter((f) => /HORARIO|FUSO|ARGUS_TOKEN/.test(f));
  const { fimExpediente: f } = cfg.rotinas;
  if (!['relatar', 'deslogar'].includes(f.acao)) fatais.push(`FIM_EXPEDIENTE_ACAO inválida: "${f.acao}" (use relatar ou deslogar).`);
  if (f.margemMin < 0 || f.margemMin > 180) fatais.push('FIM_EXPEDIENTE_MARGEM_MIN deve estar entre 0 e 180.');
  const avisos = [];
  if (f.ativo && f.acao === 'deslogar' && !f.ignorarRamais.length) {
    avisos.push('FIM_EXPEDIENTE_ACAO=deslogar sem FIM_EXPEDIENTE_IGNORAR_RAMAIS: o plantão também será desconectado. '
      + 'Liste os ramais de plantão ou use "relatar".');
  }
  return { fatais, avisos };
}

const urlValida = (u) => {
  try {
    return Boolean(new URL(u));
  } catch {
    return false;
  }
};

/** Validação do atualizador; reaproveita as checagens de horário e fuso já feitas. */
function validarAtualizador(cfg, fataisGerais) {
  const a = cfg.atualizador;
  const fatais = fataisGerais.filter((f) => /HORARIO|FUSO/.test(f));
  if (a.intervaloMs < 10_000) fatais.push('ATUALIZADOR_INTERVALO_MS deve ser de pelo menos 10000 (10 s).');
  if (!a.apps.length) fatais.push('ATUALIZADOR_APPS vazio: informe os apps do PM2 a recarregar.');
  const invalidas = a.healthUrls.filter((u) => !urlValida(u));
  if (invalidas.length) fatais.push(`ATUALIZADOR_HEALTH_URLS com URL inválida: ${invalidas.join(', ')}`);
  return { fatais, avisos: [] };
}

// Endereço de webhook também: o de chat (Slack, Teams...) leva o segredo no caminho.
const ehSegredo = (nome) => /TOKEN|SEGREDO|SENHA|SECRET|CLIENT_ID|WEBHOOK_URL/.test(nome) && !/_FILE$/.test(nome);
const oculto = (v) => (v ? 'definido' : 'vazio');
// Endereço com usuário e senha (https://usuario:senha@host): a senha não sai.
const semCredencial = (v) => v.replace(/^([a-z][\w+.-]*:\/\/)[^@/\s]+@/i, '$1***@');

/**
 * [NOVO] As opções lidas na última carregarConfig, por nome, com o padrão de cada uma.
 * Segredos (token, senha, segredo) saem só como "definido" ou "vazio".
 * @returns {{ nome: string, valor: string, padrao: string, doEnv: boolean }[]}
 */
function opcoesEmUso() {
  return [...lidas.values()]
    .map((o) => (ehSegredo(o.nome)
      ? { ...o, valor: oculto(o.valor), padrao: oculto(o.padrao) }
      : { ...o, valor: semCredencial(o.valor), padrao: semCredencial(o.padrao) }))
    .sort((a, b) => (a.nome < b.nome ? -1 : 1));
}

module.exports = { carregarConfig, validarConfig, opcoesEmUso };
