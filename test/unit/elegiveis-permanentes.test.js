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
