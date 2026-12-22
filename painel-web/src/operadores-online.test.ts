import { describe, expect, it } from 'vitest';
import { contarPorTom, filtrarOperadores, gruposDaLista, ordenarOperadores, origemLegivel, tomDoEstado } from './operadores-online';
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

  it('ordena por grupo (URA primeiro) ou por tempo no status', () => {
    expect(ordenarOperadores(lista, 'grupo').map((o) => o.ramal)).toEqual(['2', '3', '1', '4']);
    expect(ordenarOperadores(lista, 'tempo').map((o) => o.ramal)).toEqual(['2', '1', '3', '4']);
    expect(gruposDaLista(lista).map((g) => `${g.grupo}:${g.total}`)).toEqual(['RECEPTIVO - URA:1', 'GABRIEL - COMERCIAL:2', 'MAYSA - COMERCIAL:1']);
  });

  it('origem legível', () => {
    expect(origemLegivel('PREDITIVO')).toBe('Preditivo');
    expect(origemLegivel(null)).toBeNull();
  });
});
