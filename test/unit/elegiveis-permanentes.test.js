'use strict';
/**
 * [NOVO] ELEGIVEIS_PERMANENTES_URA: quem é elegível no dia (meta de ontem, venda hoje acima da meta)
 * fica na URA de vez, como os fixos: sem a regra do ocioso, fora do "Alocar todos no Ativo" e, livre
 * no Ativo, sobe sem precisar atender lá.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { RodizioService } = require('../../src/rodizio/rodizio.service');
const { ElegiveisUra } = require('../../src/rodizio/elegiveis-ura');
const { Classe } = require('../../src/domain/rodizio');
const { loggerNulo } = require('../../src/utils/logger');

const MIN = 60_000;

function servico({ ligado = true, fixos = ['100'], doDia = ['100', '200'] } = {}) {
  const svc = Object.create(RodizioService.prototype);
  const movimentos = [];
  Object.assign(svc, {
    cfg: { elegiveisPermanentesUra: ligado, tempoMinutosOcioso: 3, offlineVoltaAposMs: 0 }, log: loggerNulo,
    permanentes: new Set(), elegiveisPermanentes: new Set(), statusUra: new Map(), ramaisUra: new Set(),
    emTransferencia: new Set(), movidos: {}, atenderamNoAtivo: new Set(), esperandoAtender: new Set(),
    fixos: async () => new Set(fixos),
    elegiveis: { atualizar: async () => {}, ramaisDoDia: () => new Set(doDia) },
  });
  svc.semSaidaDaUra = () => false;
  svc.ehContaDeSupervisor = () => false;
  svc.travadoEm = () => null;
  svc.limiteOciosoMs = () => 3 * MIN;
  svc.moverParaUra = async (ramal) => { movimentos.push(`URA ${ramal}`); return true; };
  return { svc, movimentos };
}

test('elegíveis do dia entram nos permanentes junto com os fixos; com a chave desligada, só os fixos', async () => {
  const { svc } = servico();
  await svc.atualizarPermanentes();
  assert.deepEqual([...svc.permanentes].sort(), ['100', '200']);
  assert.equal(svc.motivoPermanente('100'), 'fixo');
  assert.equal(svc.motivoPermanente('200'), 'elegível do dia');
  assert.equal(svc.motivoPermanente('300'), null);

  const desligado = servico({ ligado: false }).svc;
  await desligado.atualizarPermanentes();
  assert.deepEqual([...desligado.permanentes], ['100']);
});

test('sem fixos configurados, os elegíveis do dia ainda ficam de vez', async () => {
  const { svc } = servico();
  svc.fixos = null;
  await svc.atualizarPermanentes();
  assert.deepEqual([...svc.permanentes], ['100', '200']);
});

test('livre na URA além do limite do ocioso: elegível do dia fica; quem não é elegível volta', async () => {
  const { svc } = servico();
  await svc.atualizarPermanentes();
  const agora = 10 * MIN;
  svc.statusUra.set('200', { classe: Classe.LIVRE, livreDesde: 0 });
  svc.statusUra.set('300', { classe: Classe.LIVRE, livreDesde: 0 });
  assert.equal(svc.deveDevolver('200', agora), false);
  assert.equal(svc.deveDevolver('300', agora), true);
});

test('livre no Ativo sem ter atendido: elegível do dia sobe na hora; os demais esperam atender', async () => {
  const { svc, movimentos } = servico();
  await svc.atualizarPermanentes();
  svc.lerStatus = async () => ({ classe: Classe.LIVRE, status: { idGrupo: 1 } });
  await svc.verificarOperadorDoAtivo({ ramal: '200', grupo: 1 });
  await svc.verificarOperadorDoAtivo({ ramal: '300', grupo: 1 });
  assert.deepEqual(movimentos, ['URA 200']);
  // também na URA cheia com limite (subir: false)
  await svc.verificarOperadorDoAtivo({ ramal: '200', grupo: 1 }, { subir: false });
  assert.deepEqual(movimentos, ['URA 200', 'URA 200']);
});

test('"Alocar todos no Ativo" não conta o elegível do dia entre os que saem', async () => {
  const { svc } = servico();
  await svc.atualizarPermanentes();
  svc.humanosNaUra = () => ['100', '200', '300'];
  assert.deepEqual(svc.candidatosAoAtivo(), { elegiveis: ['300'], fixos: ['100', '200'] });
});

test('ElegiveisUra.ramaisDoDia: a lista do dia, ou vazio sem ela', () => {
  const e = new ElegiveisUra({ arquivo: '/nao/existe.json', fusoHorario: 'America/Sao_Paulo', logger: loggerNulo });
  assert.deepEqual([...e.ramaisDoDia()], []);
  e.ramais = new Set(['200']);
  const copia = e.ramaisDoDia();
  copia.add('999');
  assert.deepEqual([...e.ramaisDoDia()], ['200'], 'devolve uma cópia');
});

test('[NOVO] botão "Regra do fixo": desligado (padrão) só os fixos; ligado, os elegíveis do dia também; desligar devolve à regra do ocioso', async () => {
  const { Interruptor } = require('../../src/rodizio/interruptor');
  const { svc } = servico({ ligado: false });
  svc.regraDoFixo = new Interruptor({ nome: 'Regra do fixo', arquivo: null, padrao: false, logger: loggerNulo });
  await svc.atualizarPermanentes();
  assert.deepEqual([...svc.permanentes], ['100']);

  const ligou = await svc.definirRegraDoFixo(true);
  assert.equal(ligou.ligado, true);
  assert.equal(ligou.elegiveisNaUraDeVez, 1);
  assert.deepEqual([...svc.permanentes].sort(), ['100', '200']);

  await svc.definirRegraDoFixo(false);
  assert.deepEqual([...svc.permanentes], ['100']);
  assert.equal(svc.motivoPermanente('200'), null);
});

test('[NOVO] teto do mapa: só com o botão ligado, pelos livres (4 ou mais = 4+), e só número positivo', () => {
  const { Interruptor } = require('../../src/rodizio/interruptor');
  const svc = Object.create(RodizioService.prototype);
  Object.assign(svc, { papel: 'robos', retrato: { tetosDoMapa: { 1: 20, 2: 40, 3: null, '4+': 60 } }, log: loggerNulo });
  svc.tetoDoMapa = new Interruptor({ nome: 'Teto do mapa', arquivo: null, padrao: false, logger: loggerNulo });
  assert.equal(svc.tetoDoMapaPara(1), null, 'desligado');
  svc.tetoDoMapa.definir(true);
  svc.avaliarRobos = async () => {};
  assert.deepEqual([1, 2, 3, 4, 7, 0].map((l) => svc.tetoDoMapaPara(l)), [20, 40, null, 60, 60, null]);
  assert.equal(svc.definirTetoDoMapa(false).ligado, false);
  assert.equal(svc.tetoDoMapaPara(1), null);
});

test('[NOVO] teto do mapa: sobe 10 a cada 30 s com a URA parada; derivação, URA agressiva ou sem livre voltam à base', () => {
  const svc = Object.create(RodizioService.prototype);
  const t0 = 1_000_000;
  let status = 'calma';
  Object.assign(svc, {
    papel: 'robos', retrato: { tetosDoMapa: { 1: 10, 2: 20 } }, cfg: { robosTetoSubirMs: 30_000 }, tetoDoMapa: { ligado: () => true },
    ramaisRobos: Array.from({ length: 58 }, (_, i) => String(i)), comLivreDesde: t0, ultimoAtendimentoUraEm: t0 - 600_000,
    statusAtualDaUra: () => status,
  });
  assert.deepEqual([0, 29, 30, 60, 90].map((s) => svc.tetoDoMapaPara(1, t0 + s * 1000)), [10, 10, 20, 30, 40], 'conta de quando há livre, não da última derivação antiga');
  assert.equal(svc.tetoDoMapaPara(2, t0 + 3_600_000), 58, 'até o total de robôs');
  status = 'agressiva';
  assert.equal(svc.tetoDoMapaPara(1, t0 + 90_000), 10);
  status = 'calma';
  svc.ultimoAtendimentoUraEm = t0 + 80_000;
  assert.equal(svc.tetoDoMapaPara(2, t0 + 90_000), 20, 'derivou há 10 s');
  svc.comLivreDesde = null;
  assert.equal(svc.tetoDoMapaPara(1, t0 + 900_000), 10);
  svc.comLivreDesde = t0;
  svc.cfg.robosTetoSubirMs = 0;
  assert.equal(svc.tetoDoMapaPara(1, t0 + 900_000), 10, '0 = não sobe');
});

test('[NOVO] subida dos robôs: o último livre atende no meio, para de ligar e reavalia', async () => {
  const { Classe: C } = require('../../src/domain/rodizio');
  const svc = Object.create(RodizioService.prototype);
  const agora = Date.now();
  Object.assign(svc, {
    papel: 'robos', log: loggerNulo, ramaisRobos: ['900', '901', '902', '903'], ramaisUra: new Set(['200']),
    statusUra: new Map([['200', { classe: C.LIVRE, ts: agora, livreDesde: agora - 60_000 }]]),
    permanentes: new Set(), retrato: { statusUra: 'normal' },
    cfg: { robosCalculo: 'fixo', robosPorLivre: 4, reativarRobos: true, minRobosDesligadosMs: 0, intervaloSubidaMs: 0, pollUraMs: 5000 },
  });
  const ligados = [];
  svc.robos = {
    situacao: () => ({ ligados: 0, total: 4, ultimaReducao: 0, ultimoAumento: 0 }),
    async aumentar(ramais, alvo, motivo, { continuar }) {
      for (const r of ramais.slice(0, alvo)) {
        if (!continuar()) return true;
        ligados.push(r);
        if (ligados.length === 2) svc.statusUra.set('200', { classe: C.ATENDIMENTO, ts: Date.now() }); // atendeu
      }
      return false;
    },
  };
  svc.registrarMudancaDeLivres = () => {};
  await svc.aplicarDecisaoDosRobos();
  assert.deepEqual(ligados, ['900', '901'], 'parou no 3º');
  assert.equal(svc.reavaliarRobos, true, 'pede outra rodada (que desliga)');
});
