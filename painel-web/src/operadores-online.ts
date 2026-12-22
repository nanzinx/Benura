/**
 * [NOVO] Tela "Operadores online" (como a da Argus): tom de cada estado, filtros e ordem.
 * Os dados vêm do rodízio (operadoresOnline): URA e grupos do Ativo, sem Digital nem contas de teste.
 */

import type { OperadorOnline } from './tipos';

export type TomDoEstado = 'livre' | 'atendimento' | 'pausa' | 'outro';

/** Livre verde, atendimento vermelho, pausas amarelo, o resto (Disc. Manual…) oliva: as cores da Argus. */
export function tomDoEstado(o: Pick<OperadorOnline, 'classe' | 'pausa'>): TomDoEstado {
  if (o.classe === 'livre') return 'livre';
  if (o.classe === 'atendimento') return 'atendimento';
  return o.pausa ? 'pausa' : 'outro';
}

export const NOMES_DOS_TONS: Record<TomDoEstado, string> = {
  livre: 'Livres', atendimento: 'Em atendimento', pausa: 'Em pausa', outro: 'Outros',
};

const sem = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "PREDITIVO" → "Preditivo". */
export const origemLegivel = (o: string | null | undefined) => (o ? o.charAt(0).toUpperCase() + o.slice(1).toLowerCase() : null);

export interface Filtro { busca: string; tom: TomDoEstado | null; local: 'todos' | 'ura' | 'ativo'; grupo: string | null }

export function filtrarOperadores(lista: OperadorOnline[], f: Filtro): OperadorOnline[] {
  const busca = sem(f.busca.trim());
  return lista.filter((o) => (f.local === 'todos' || o.local === f.local)
    && (!f.grupo || o.grupo === f.grupo)
    && (!f.tom || tomDoEstado(o) === f.tom)
    && (!busca || sem(o.nome ?? '').includes(busca) || o.ramal.includes(busca) || sem(o.estado ?? '').includes(busca)));
}

/** Como a Argus: por grupo (a URA primeiro) e nome; ou quem está há mais tempo no status primeiro. */
export function ordenarOperadores(lista: OperadorOnline[], por: 'grupo' | 'tempo'): OperadorOnline[] {
  const desde = (o: OperadorOnline) => (o.desde ? new Date(o.desde).getTime() : Infinity);
  const nome = (a: OperadorOnline, b: OperadorOnline) => (a.nome ?? a.ramal).localeCompare(b.nome ?? b.ramal, 'pt-BR');
  return [...lista].sort((a, b) => {
    if (por === 'tempo') return desde(a) - desde(b) || nome(a, b);
    if (a.local !== b.local) return a.local === 'ura' ? -1 : 1;
    return (a.grupo ?? '').localeCompare(b.grupo ?? '', 'pt-BR') || nome(a, b);
  });
}

export function contarPorTom(lista: OperadorOnline[]): Record<TomDoEstado, number> {
  const c: Record<TomDoEstado, number> = { livre: 0, atendimento: 0, pausa: 0, outro: 0 };
  for (const o of lista) c[tomDoEstado(o)] += 1;
  return c;
}

/** Grupos na ordem da tela, com quantos há em cada. */
export function gruposDaLista(lista: OperadorOnline[]): { grupo: string; local: 'ura' | 'ativo'; total: number }[] {
  const m = new Map<string, { grupo: string; local: 'ura' | 'ativo'; total: number }>();
  for (const o of ordenarOperadores(lista, 'grupo')) {
    const g = o.grupo ?? '—';
    const atual = m.get(g) ?? { grupo: g, local: o.local, total: 0 };
    atual.total += 1;
    m.set(g, atual);
  }
  return [...m.values()];
}
