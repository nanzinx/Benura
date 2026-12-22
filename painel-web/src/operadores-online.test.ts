import { describe, expect, it } from 'vitest';
import { classificar, contarPorTom, filtrarOperadores, gruposDaLista, ordenarPorGrupo, origemDaLigacao, origemLegivel, pausaDeDescanso, proximaOrdem, tempoPorExtenso, tomDoEstado } from './operadores-online';
import type { OperadorOnline } from './tipos';

const op = (ramal: string, classe: OperadorOnline['classe'], extra: Partial<OperadorOnline> = {}): OperadorOnline => ({
  ramal, nome: `Pessoa ${ramal}`, grupo: 'GABRIEL - COMERCIAL', local: 'ativo', classe, estado: null, pausa: null, desde: null, origem: null, ...extra,
});

describe('operadores online', () => {
  const lista = [
    op('1', 'livre', { desde: '2026-12-22T10:05:00Z' }),
    op('2', 'atendimento', { grupo: 'RECEPTIVO - URA', local: 'ura', desde: '2026-12-22T10:00:00Z' }),
    op('3', 'outro', { pausa: 'Almoço', estado: 'Almoço', nome: 'Ábia' }),
    op('4', 'outro', { estado: 'Disc. Manual', grupo: 'MAYSA - COMERCIAL' }),
  ];

  it('cores como na Argus', () => {
    expect(lista.map(tomDoEstado)).toEqual(['livre', 'atendimento', 'pausa', 'outro']);
    expect(contarPorTom(lista)).toEqual({ livre: 1, atendimento: 1, pausa: 1, outro: 1 });
  });

  it('filtra por busca sem acento, tom, local e grupo', () => {
    expect(filtrarOperadores(lista, { busca: 'abia', tom: null, local: 'todos', grupo: null }).map((o) => o.ramal)).toEqual(['3']);
    expect(filtrarOperadores(lista, { busca: '', tom: 'pausa', local: 'todos', grupo: null }).map((o) => o.ramal)).toEqual(['3']);
    expect(filtrarOperadores(lista, { busca: '', tom: null, local: 'ura', grupo: null }).map((o) => o.ramal)).toEqual(['2']);
    expect(filtrarOperadores(lista, { busca: '', tom: null, local: 'todos', grupo: 'MAYSA - COMERCIAL' }).map((o) => o.ramal)).toEqual(['4']);
  });

  it('blocos por grupo, com a URA primeiro', () => {
    expect(ordenarPorGrupo(lista).map((o) => o.ramal)).toEqual(['2', '3', '1', '4']);
    expect(gruposDaLista(lista).map((g) => `${g.grupo}:${g.total}`)).toEqual(['RECEPTIVO - URA:1', 'GABRIEL - COMERCIAL:2', 'MAYSA - COMERCIAL:1']);
  });

  it('todos juntos na ordem da Argus: Livre, Atendimento, Disc. Manual e pausas, mais tempo primeiro', () => {
    const h = (min: number) => new Date(Date.UTC(2026, 11, 22, 10, 60 - min)).toISOString();
    const l = [
      op('p1', 'outro', { pausa: 'Banheiro', desde: h(3) }), op('p2', 'outro', { pausa: 'LIGAÇÃO - WPP', desde: h(23) }),
      op('d', 'outro', { estado: 'Disc. Manual', desde: h(1), origem: 'Manual' }), op('a', 'atendimento', { desde: h(1), origem: 'Preditivo' }),
      op('l1', 'livre', { desde: h(1) }), op('l2', 'livre', { desde: h(4), origem: 'Preditivo' }), op('l3', 'livre'),
    ];
    const ramais = (o: Parameters<typeof classificar>[1]) => classificar(l, o).map((x) => x.ramal);
    expect(ramais({ coluna: 'argus', inverso: false })).toEqual(['l2', 'l1', 'l3', 'a', 'd', 'p2', 'p1']);
    expect(ramais({ coluna: 'tempo', inverso: false }).slice(0, 3)).toEqual(['p2', 'l2', 'p1']);
    expect(ramais({ coluna: 'origem', inverso: false }).slice(0, 2)).toEqual(['d', 'a']);
    expect(origemDaLigacao(l[5]!)).toBeNull(); // livre: a Argus não mostra origem
  });

  it('clique no cabeçalho: ordena, inverte e volta à ordem da Argus', () => {
    const um = proximaOrdem({ coluna: 'argus', inverso: false }, 'tempo');
    const dois = proximaOrdem(um, 'tempo');
    expect([um, dois, proximaOrdem(dois, 'tempo')]).toEqual([{ coluna: 'tempo', inverso: false }, { coluna: 'tempo', inverso: true }, { coluna: 'argus', inverso: false }]);
  });

  it('tempo e pausas como na Argus', () => {
    expect([282, 3, 3909].map(tempoPorExtenso)).toEqual(['4 min 42 seg', '0 min 03 seg', '1 h 05 min 09 seg']);
    expect(['Almoço', 'Banheiro', 'LIGAÇÃO - WPP', 'RETENÇÃO'].map(pausaDeDescanso)).toEqual([true, true, false, false]);
  });

  it('origem legível', () => {
    expect(origemLegivel('PREDITIVO')).toBe('Preditivo');
    expect(origemLegivel(null)).toBeNull();
  });
});
