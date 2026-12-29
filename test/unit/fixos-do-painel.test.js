'use strict';
/** [NOVO] "Tornar fixo na URA" pelo painel: vale todo dia, até tirarem; a trava do dia manda mais. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RodizioService } = require('../../src/rodizio/rodizio.service');
const { FixosDoPainel } = require('../../src/rodizio/fixos-do-painel');
const { TravasManuais } = require('../../src/rodizio/travas-manuais');
const { AcoesOperador } = require('../../src/rodizio/acoes-operador');
const { DiretorioOperadores } = require('../../src/integrations/argus/diretorio-operadores.service');
const { resolverFixos } = require('../../src/integrations/argus/fixos');
const { lerFixosDoPainel } = require('../../src/utils/automacao');
const { lerFixos, juntarFixos, calcular } = require('../../src/domain/liberados-ura');
const { Classe } = require('../../src/domain/rodizio');
const { RoteamentoService } = require('../../src/services/roteamento.service');
const { loggerNulo } = require('../../src/utils/logger');

const op = (ramal, nome, idGrupo, sup) => ({ idUsuario: Number(ramal), nome, ramal, idTipoUsuario: 2, ativo: true,
  campanhas: [{ idGrupoUsuario: idGrupo, idUsuarioSupervisor: sup.id, nomeUsuarioSupervisor: sup.nome }] });
const RITA = { id: 1, nome: 'RITA GOMES' };
const CAIO = { id: 2, nome: 'CAIO NEVES' };

async function montar({ transferir = async () => true, usuarios = null } = {}) {
  const { TipoUsuario } = require('../../src/integrations/argus/argus.client');
  const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fixos-')), 'state.json');
  const lista = (usuarios ?? [op('301', 'PEDRO TESTE LIMA', 3, RITA), op('302', 'OTTO RAMOS', 3, RITA), op('401', 'LARA FIXA', 7, CAIO), op('402', 'NINA PAZ', 4, CAIO)])
    .map((u) => ({ ...u, idTipoUsuario: TipoUsuario.OPERADOR }));
  const client = {
    listarUsuarios: async () => [...lista, ...[RITA, CAIO].map((s) => ({ idUsuario: s.id, nome: s.nome, idTipoUsuario: TipoUsuario.ADMINISTRATIVO, ativo: true, campanhas: [] }))],
    listarGrupos: async () => [{ idGrupoUsuario: 3, grupoUsuarioDesc: 'RITA - COMERCIAL' }, { idGrupoUsuario: 4, grupoUsuarioDesc: 'CAIO - COMERCIAL' }, { idGrupoUsuario: 7, grupoUsuarioDesc: 'URA' }],
    statusOperador: async (r) => ({ descricaoStatus: 'livre', idGrupo: 3, nome: `R${r}` }),
  };
  const diretorio = new DiretorioOperadores({ client, cfg: { grupoUraId: 7, gruposAtivosIds: [3, 4], cacheDiretorioMs: 60_000 }, logger: loggerNulo });
  const regras = { equipesFixasUra: ['CAIO NEVES'] };
  const transferidos = [];
  const criar = () => {
    const fixosPainel = new FixosDoPainel({ arquivo, logger: loggerNulo });
    const fixos = (doPainel) => async () => {
      await diretorio.atualizar();
      return resolverFixos(diretorio, { ...regras, fixosDoPainel: () => (doPainel ? fixosPainel.todos() : {}) }).ramais;
    };
    const svc = new RodizioService({
      client, diretorio, transferencias: { transferir: async (r, g) => { transferidos.push(`${r}→${g}`); return transferir(r, g); } },
      robos: { situacao: () => ({ ligados: 0 }), resumo: () => ({ ligados: 0 }), ligados: new Set() }, repositorio: { salvar: () => {} }, logger: loggerNulo,
      travas: new TravasManuais({ arquivo: null, fusoHorario: 'America/Sao_Paulo', logger: loggerNulo }),
      elegiveis: { permite: () => false, atualizar: async () => {}, ramaisDoDia: () => new Set() },
      fixosPainel, fixos: fixos(true), fixosDaBase: fixos(false),
      cfg: { robosModo: 'panico', pollUraMs: 5000, tempoNaUraMs: 180_000, grupoUraId: 7, concorrencia: 2, gruposAtivosIds: [3, 4], equipesFixasUra: ['CAIO NEVES'],
        descricoesStatus: { livres: ['livre'], atendimento: ['em atendimento'] } },
    });
    svc.ramaisUra = new Set(['401']);
    svc.gruposAtivos = [{ idGrupoUsuario: 3, ramaisOperadores: ['301', '302'] }, { idGrupoUsuario: 4, ramaisOperadores: ['402'] }];
    svc.avaliarRobos = async () => {};
    return svc;
  };
  const svc = criar();
  await svc.atualizarPermanentes();
  return { svc, criar, arquivo, diretorio, regras, transferidos, acoes: new AcoesOperador({ client, rodizio: svc, cfg: {}, logger: loggerNulo }) };
}

const livreHaMuito = (svc, r) => svc.statusUra.set(r, { classe: Classe.LIVRE, ts: Date.now(), livreDesde: Date.now() - 3_600_000 });

test('fixar: sobe na hora, não sai pelo ocioso, volta ao grupo da equipe escolhida e continua fixo depois de reiniciar', async () => {
  const { svc, criar, acoes, arquivo, transferidos } = await montar();
  const { equipes, atual } = await acoes.equipes('301');
  assert.deepEqual(equipes.map((e) => [e.nome, e.grupoId, e.fixa]), [['CAIO NEVES', 4, true], ['RITA GOMES', 3, false]], 'a equipe fixa primeiro');
  assert.equal(atual, 'RITA GOMES');

  assert.equal((await acoes.fixar('301', 'CAIO NEVES', 'ana')).pendente, false);
  assert.deepEqual(transferidos, ['301→7']);
  livreHaMuito(svc, '301');
  assert.equal(svc.deveDevolver('301', Date.now()), false);
  assert.equal(await svc.grupoDeVolta('301'), 4, 'o grupo da equipe nova, não o de origem');
  assert.equal(lerFixosDoPainel(arquivo)['301'].fixo, true, 'o roteador e o painel leem do arquivo');

  const reiniciado = criar();
  await reiniciado.atualizarPermanentes();
  assert.equal(reiniciado.motivoPermanente('301'), 'fixo');
});

test('a Argus não aceitou agora: continua fixo e sobe quando ficar livre, mesmo fora da lista do dia', async () => {
  let aceita = false;
  const { svc, acoes, transferidos } = await montar({ transferir: async () => aceita });
  assert.equal((await acoes.fixar('301', null)).pendente, true);
  aceita = true;
  await svc.subirDoAtivo();
  assert.deepEqual(transferidos, ['301→7', '301→7'], 'só o fixo sobe');
  assert.ok(svc.ramaisUra.has('301'));
});

test('a trava do dia manda mais que o fixo; fixar de novo solta a trava', async () => {
  const { svc, acoes, transferidos } = await montar();
  await acoes.fixar('301', 'CAIO NEVES');
  await acoes.mover('301', 'ativo');
  assert.equal(transferidos.at(-1), '301→4');
  const antes = transferidos.length;
  await svc.subirDoAtivo();
  assert.equal(transferidos.filter((t) => t.startsWith('301')).length, antes, 'travado no Ativo: não sobe');
  await acoes.fixar('301', 'CAIO NEVES');
  assert.equal(svc.travadoEm('301'), null);
  assert.ok(svc.ramaisUra.has('301'));
});

test('tirar dos fixos: vale para o do painel e para quem está na equipe fixa; quem não é fixo e equipe errada são recusados', async () => {
  const { svc, acoes, arquivo } = await montar();
  await acoes.fixar('301', null);
  await acoes.desafixar('301');
  assert.equal(lerFixosDoPainel(arquivo)['301'], undefined);
  livreHaMuito(svc, '301');
  assert.equal(svc.deveDevolver('301', Date.now()), true, 'volta à regra do ocioso');

  assert.equal(svc.motivoPermanente('401'), 'fixo', 'da equipe fixa');
  await acoes.desafixar('401');
  assert.equal(svc.motivoPermanente('401'), null);
  assert.equal(lerFixosDoPainel(arquivo)['401'].fixo, false);
  await acoes.fixar('401', null);
  assert.equal(svc.motivoPermanente('401'), 'fixo');

  await assert.rejects(acoes.desafixar('302'), /não é fixo/);
  await assert.rejects(acoes.fixar('302', 'NINGUEM'), /não encontrada/);
});

test('o ramal mudou de dono na Argus: a escolha do painel deixa de valer', async () => {
  const { diretorio } = await montar();
  const r = resolverFixos(diretorio, { fixosDoPainel: () => ({ 301: { fixo: true, nome: 'Outra Pessoa' }, 302: { fixo: true, nome: 'Otto Ramos' } }) });
  assert.deepEqual([...r.ramais], ['302']);
  assert.match(r.faltando[0].motivo, /mudou de dono/);
});

test('roteador: fixo pelo painel depois da carga não é levado ao Ativo por uma ida pendente', () => {
  const svc = Object.create(RoteamentoService.prototype);
  Object.assign(svc, { regras: { fixosDoPainel: () => ({ 301: { fixo: true } }) }, travas: () => () => null, retencao: () => ({ ativa: false }) });
  assert.equal(svc.motivoDeRetencao('301', { fila: 'ATIVO' }).resultado, 'RETIDO_NA_URA');
  assert.equal(svc.motivoDeRetencao('302', { fila: 'ATIVO' }), null);
  assert.equal(svc.temFixos(), true);
});

test('liberados: o fixo do painel entra no comunicado pelo nome completo, sem pegar outra pessoa de mesmo nome', () => {
  const fixos = juntarFixos(lerFixos('Renata, Eduardo (CLT)'), [
    { fixo: true, nome: 'PEDRO TESTE LIMA' }, { fixo: true, nome: 'RENATA ALVES' }, { fixo: false, nome: 'EDUARDO REIS' }]);
  assert.deepEqual(fixos.map((f) => f.nome), ['Renata', 'Pedro']);
  const r = calcular({ meta: 100, fixos, vendas: [{ nome: 'Pedro Outro', valor: 90 }, { nome: 'Pedro Teste Lima', valor: 10 }] });
  assert.deepEqual(r.liberados.map((x) => x.nome), ['Pedro Teste Lima', 'Renata']);
});
