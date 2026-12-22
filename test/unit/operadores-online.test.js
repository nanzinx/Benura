'use strict';
/** [NOVO] Tela "Operadores online": URA + grupos do Ativo, sem Digital, teste, robôs nem deslogados. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { RodizioService } = require('../../src/rodizio/rodizio.service');
const { Classe } = require('../../src/domain/rodizio');
const { loggerNulo } = require('../../src/utils/logger');

const STATUS = {
  301: { descricaoStatus: 'Livre', idGrupo: 3, nome: 'Caio', tempoStatus: 30_000, origemDerivacao: 'Preditivo' },
  302: { descricaoStatus: 'Pausa', descricaoPausa: 'Almoço', idGrupo: 3, nome: 'Duda', tempoStatus: 600_000 },
  303: null, // deslogado
  401: { descricaoStatus: 'Livre', idGrupo: 4, nome: 'Eva', tempoStatus: 0 },
};

function montar({ quadroOperadoresMs = 10_000 } = {}) {
  const lidos = [];
  const client = { statusOperador: async (r) => { lidos.push(r); return STATUS[r] ?? null; } };
  const svc = new RodizioService({
    client, transferencias: { transferir: async () => true },
    robos: { situacao: () => ({ ligados: 0 }), resumo: () => ({ ligados: 0 }), ligados: new Set() },
    repositorio: { salvar: () => {} }, logger: loggerNulo,
    cfg: {
      robosModo: 'panico', pollUraMs: 5000, tempoNaUraMs: 180_000, grupoUraId: 7, concorrencia: 2, gruposAtivosIds: [3, 4],
      quadroOperadoresMs, descricoesStatus: { livres: ['livre'], atendimento: ['em atendimento'] },
    },
  });
  const agora = Date.now();
  svc.grupoUraDesc = 'RECEPTIVO - URA';
  svc.ramaisUra = new Set(['201', '202', '900']);
  svc.ramaisRobos = ['900'];
  svc.gruposAtivos = [
    { idGrupoUsuario: 3, grupoUsuarioDesc: 'GABRIEL - COMERCIAL', ramaisOperadores: ['301', '302', '303'] },
    { idGrupoUsuario: 4, grupoUsuarioDesc: 'DIGITAL', ramaisOperadores: ['401'] },
  ];
  svc.statusUra.set('201', { classe: Classe.ATENDIMENTO, ts: agora, detalhe: { nome: 'Ana', descricao: 'Em Atendimento', origem: 'Manual', statusDesde: agora - 5000 } });
  svc.statusUra.set('202', { classe: Classe.LIVRE, ts: agora, livreDesde: agora, detalhe: { nome: 'Teste Benguard', descricao: 'Livre' } });
  svc.statusUra.set('900', { classe: Classe.LIVRE, ts: agora, detalhe: { nome: 'OPER VIRTUAL 1', descricao: 'Livre' } });
  return { svc, lidos };
}

test('operadores online: URA e Ativo com status, sem Digital, teste, robô nem deslogado', async () => {
  const { svc, lidos } = montar();
  svc.retencao = { ativa: true, resumo: () => ({}) }; // com o rodízio pausado a tela continua sendo lida
  await svc.cicloAtivo();
  assert.deepEqual(lidos.sort(), ['301', '302', '303', '401']);
  const lista = svc.operadoresOnline();
  assert.deepEqual(lista.map((o) => `${o.ramal}:${o.grupo}:${o.estado}`), [
    '201:RECEPTIVO - URA:Em Atendimento',
    '301:GABRIEL - COMERCIAL:Livre',
    '302:GABRIEL - COMERCIAL:Almoço',
  ]);
  assert.equal(lista[0].origem, 'Manual');
  assert.equal(lista[1].origem, 'Preditivo');
  assert.equal(lista[2].pausa, 'Almoço');
  assert.ok(Date.now() - new Date(lista[2].desde).getTime() >= 600_000);
  assert.ok(svc.resumo().operadoresOnline.length === 3);
  assert.deepEqual(svc.operadoresDeslogados().map((o) => `${o.ramal}:${o.local}:${o.grupo}`), ['303:ativo:GABRIEL - COMERCIAL']);
});

test('operadores online: não relê dentro do intervalo, e 0 desliga a leitura', async () => {
  const { svc, lidos } = montar();
  svc.retencao = { ativa: true };
  await svc.cicloAtivo();
  await svc.cicloAtivo();
  assert.equal(lidos.length, 4, 'segunda volta dentro dos 10 s: ninguém relido');
  const desligado = montar({ quadroOperadoresMs: 0 });
  desligado.svc.retencao = { ativa: true };
  await desligado.svc.cicloAtivo();
  assert.equal(desligado.lidos.length, 0);
});

test('operadores online: mover pelo painel não faz a pessoa sumir, e a trava aparece', async () => {
  const { svc } = montar();
  const { TravasManuais } = require('../../src/rodizio/travas-manuais');
  svc.travas = new TravasManuais({ arquivo: null, fusoHorario: 'America/Sao_Paulo', logger: loggerNulo });
  svc.avaliarRobos = async () => {};
  await svc.lerQuadroDoAtivo();
  const achar = (r) => svc.operadoresOnline().find((o) => o.ramal === r);

  assert.equal((await svc.moverManual('301', 'ura')).ok, true);
  await svc.lerQuadroDoAtivo(); // antes de a URA ser lida: continua na tela, já na URA
  assert.deepEqual([achar('301').local, achar('301').nome, achar('301').estado, achar('301').travado], ['ura', 'Caio', 'Livre', 'ura']);
  assert.ok(svc.operadoresOnline().filter((o) => o.ramal === '301').length === 1);

  await svc.atualizarStatusUra('301');
  assert.equal((await svc.moverManual('301', 'ativo', null, { rodizio: true })).ok, true);
  assert.deepEqual([achar('301').local, achar('301').nome, achar('301').travado, achar('301').noRodizio], ['ativo', 'Caio', null, true]);
});
