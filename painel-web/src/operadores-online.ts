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

export type Coluna = 'argus' | 'grupo' | 'nome' | 'estado' | 'tempo' | 'origem';
export interface Ordem { coluna: Coluna; inverso: boolean }

/** A ordem da tela da Argus: Livre, Atendimento, Disc. Manual (e outros) e as pausas. */
const ORDEM_DOS_TONS: Record<TomDoEstado, number> = { livre: 0, atendimento: 1, outro: 2, pausa: 3 };

const inicio = (o: OperadorOnline) => (o.desde ? new Date(o.desde).getTime() : Infinity);
const comparar = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '', 'pt-BR');
const porNome = (a: OperadorOnline, b: OperadorOnline) => comparar(a.nome ?? a.ramal, b.nome ?? b.ramal);
/** Há mais tempo no status primeiro; sem horário, no fim. */
const porTempo = (a: OperadorOnline, b: OperadorOnline) => (inicio(a) === inicio(b) ? 0 : inicio(a) - inicio(b));
const comoNaArgus = (a: OperadorOnline, b: OperadorOnline) => ORDEM_DOS_TONS[tomDoEstado(a)] - ORDEM_DOS_TONS[tomDoEstado(b)] || porTempo(a, b) || porNome(a, b);

/** A Argus só mostra a origem de quem está em ligação. */
export const origemDaLigacao = (o: OperadorOnline) => (['livre', 'pausa'].includes(tomDoEstado(o)) ? null : origemLegivel(o.origem));

const COMPARADORES: Record<Coluna, (a: OperadorOnline, b: OperadorOnline) => number> = {
  argus: comoNaArgus,
  grupo: (a, b) => comparar(a.grupo, b.grupo),
  nome: porNome,
  estado: (a, b) => comparar(a.estado, b.estado),
  tempo: porTempo,
  origem: (a, b) => Number(!origemDaLigacao(a)) - Number(!origemDaLigacao(b)) || comparar(origemDaLigacao(a), origemDaLigacao(b)),
};

/** Todos juntos, pela coluna clicada; empate segue a ordem da Argus. */
export function classificar(lista: OperadorOnline[], { coluna, inverso }: Ordem): OperadorOnline[] {
  return [...lista].sort((a, b) => (inverso ? -1 : 1) * COMPARADORES[coluna](a, b) || comoNaArgus(a, b));
}

/** Clique no cabeçalho: ordena, inverte e, no terceiro, volta à ordem da Argus. */
export function proximaOrdem(atual: Ordem, coluna: Coluna): Ordem {
  if (atual.coluna !== coluna) return { coluna, inverso: false };
  return atual.inverso ? { coluna: 'argus', inverso: false } : { coluna, inverso: true };
}

/** 282 → "4 min 42 seg", como na Argus. */
export function tempoPorExtenso(seg: number): string {
  const s = Math.max(0, Math.floor(seg));
  const dois = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${dois(m)} min ${dois(s % 60)} seg` : `${m} min ${dois(s % 60)} seg`;
}

/** Pausa de descanso é amarela; a de trabalho (LIGAÇÃO - WPP, RETENÇÃO…), laranja. */
export const pausaDeDescanso = (pausa: string | null) => /almoco|banheiro|lanche|cafe|descanso|intervalo|particular/.test(sem(pausa ?? ''));

/** Blocos por grupo (a URA primeiro), cada um em ordem de nome. */
export function ordenarPorGrupo(lista: OperadorOnline[]): OperadorOnline[] {
  return [...lista].sort((a, b) => Number(a.local !== 'ura') - Number(b.local !== 'ura') || comparar(a.grupo, b.grupo) || porNome(a, b));
}

export function contarPorTom(lista: OperadorOnline[]): Record<TomDoEstado, number> {
  const c: Record<TomDoEstado, number> = { livre: 0, atendimento: 0, pausa: 0, outro: 0 };
  for (const o of lista) c[tomDoEstado(o)] += 1;
  return c;
}

/** Grupos na ordem da tela, com quantos há em cada. */
export function gruposDaLista(lista: OperadorOnline[]): { grupo: string; local: 'ura' | 'ativo'; total: number }[] {
  const m = new Map<string, { grupo: string; local: 'ura' | 'ativo'; total: number }>();
  for (const o of ordenarPorGrupo(lista)) {
    const g = o.grupo ?? '—';
    const atual = m.get(g) ?? { grupo: g, local: o.local, total: 0 };
    atual.total += 1;
    m.set(g, atual);
  }
  return [...m.values()];
}
