/**
 * [NOVO] Flyer "todos na URA": a imagem (1080 × 1350, retrato do WhatsApp) para o dia em que o time todo
 * está liberado. Sem nomes: só o recado. Desenhado num canvas, no navegador: nada sai do painel.
 */

import { reaisInteiros } from './liberados-ura';

export const LARGURA = 1080;
export const ALTURA = 1350;
/** Desenha em dobro, para o texto continuar nítido depois que o WhatsApp comprime. */
const ESCALA = 2;
const FONTE = '"Inter Variable", "Segoe UI", system-ui, Arial, sans-serif';
const C = { fundo: '#071a3d', marinho: '#0a2350', azul: '#1a4fb8', amarelo: '#f5b800', branco: '#ffffff', claro: '#b9cbee', texto: '#0a2350', cinza: '#51617f' };

const DIAS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

/** "2026-12-28" → "Segunda-feira, 28/12". */
export function diaDoFlyer(dia: string): string {
  return `${DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
}

/** Os três recados do cartão branco. */
export const passosDoFlyer = (meta: number) => [
  { icone: 'fone', titulo: 'Fique Livre na Argus', texto: 'É assim que a ligação chega até você.' },
  { icone: 'ligacao', titulo: 'Atenda com capricho', texto: 'O cliente já está na linha, esperando.' },
  { icone: 'trofeu', titulo: 'Garanta a próxima URA', texto: `Venda ${reaisInteiros(meta)} ou mais hoje.` },
] as const;

/** [NOVO] O texto que vai junto com a imagem, no formato do comunicado (src/domain/liberados-ura.js). */
export function textoDoFlyer(dia: string, meta: number): string {
  return [
    `📢 *URA — Hoje é dia de TODOS na URA (${dia.slice(8, 10)}/${dia.slice(5, 7)})*`,
    '',
    'Bom dia, time! Hoje a URA está *liberada para o time inteiro*:',
    '👉 *Não precisa ter batido a meta* para ficar na URA hoje.',
    '',
    '📌 *Como fazer:*',
    '1️⃣ *Fique Livre na Argus* — é assim que a ligação chega até você.',
    '2️⃣ *Atenda com capricho* — o cliente já está na linha, esperando.',
    '',
    '🏆 *Garanta a próxima URA:*',
    `👉 Venda *${reaisInteiros(meta)} ou mais hoje*.`,
    '',
    '⚠️ *ATENÇÃO:* todas as ligações serão *acompanhadas*. Caso seja identificado *qualquer desvio de conduta*, o colaborador será *banido da URA pelo restante do mês*.',
    '',
    'Bora pra cima! 🚀',
  ].join('\n');
}

/** Ícones do lucide (24 × 24), os mesmos do painel. */
const ICONES: Record<string, string[]> = {
  fone: ['M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3'],
  ligacao: ['M13 2a9 9 0 0 1 9 9', 'M13 6a5 5 0 0 1 5 5', 'M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384'],
  trofeu: ['M10 14.66V17a1 1 0 0 1-1 1 2 2 0 0 0-2 2v2', 'M14 14.66V17a1 1 0 0 0 1 1 2 2 0 0 1 2 2v2', 'M17.916 10H19.5A2.5 2.5 0 0 0 22 7.5V5a1 1 0 0 0-1-1h-3', 'M4 22h16', 'M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z', 'M6.084 10H4.5A2.5 2.5 0 0 1 2 7.5V5a1 1 0 0 1 1-1h3'],
  atencao: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
};

/** Desenha o flyer do dia. Espera a fonte do painel carregar (sem ela, sai com a do sistema). */
export async function desenharFlyer(tela: HTMLCanvasElement, { dia, meta }: { dia: string; meta: number }): Promise<void> {
  await Promise.all([500, 700, 900].map((p) => document.fonts.load(`${p} 40px "Inter Variable"`, 'Açã'))).catch(() => undefined);
  tela.width = LARGURA * ESCALA;
  tela.height = ALTURA * ESCALA;
  const c = tela.getContext('2d');
  if (!c) throw new Error('este navegador não desenha imagens');
  c.scale(ESCALA, ESCALA);
  c.textBaseline = 'alphabetic';

  const caixa = (x: number, y: number, l: number, a: number, r: number, cor: string | CanvasGradient) => {
    c.fillStyle = cor;
    c.beginPath();
    c.roundRect(x, y, l, a, r);
    c.fill();
  };
  const escrever = (t: string, x: number, y: number, tam: number, peso: number, cor: string, espaco = 0) => {
    c.font = `${peso} ${tam}px ${FONTE}`;
    c.letterSpacing = `${espaco}px`;
    c.fillStyle = cor;
    c.fillText(t, x, y);
    return c.measureText(t).width;
  };
  const icone = (nome: string, x: number, y: number, tam: number, cor: string) => {
    c.save();
    c.translate(x, y);
    c.scale(tam / 24, tam / 24);
    Object.assign(c, { strokeStyle: cor, lineWidth: 2, lineCap: 'round', lineJoin: 'round' });
    for (const d of ICONES[nome] ?? []) c.stroke(new Path2D(d));
    c.restore();
  };

  // Fundo: marinho, com um clarão azul atrás da onda de voz
  c.fillStyle = C.fundo;
  c.fillRect(0, 0, LARGURA, ALTURA);
  const luz = c.createRadialGradient(900, 330, 0, 900, 330, 760);
  luz.addColorStop(0, C.azul);
  luz.addColorStop(1, 'rgba(26, 79, 184, 0)');
  c.fillStyle = luz;
  c.fillRect(0, 0, LARGURA, ALTURA);

  // A onda de voz do logo, grande, à direita
  [[770, 150], [830, 290], [890, 200], [950, 390], [1010, 250]].forEach(([x = 0, a = 0], i) => {
    c.globalAlpha = i % 2 ? 1 : 0.9;
    caixa(x, 390 - a / 2, 32, a, 16, i % 2 ? C.amarelo : C.branco);
  });
  c.globalAlpha = 1;

  // Marca e data
  escrever('Ben', 72, 122, 44, 800, C.branco, -1);
  c.font = `800 44px ${FONTE}`;
  c.letterSpacing = '-1px';
  escrever('URA', 72 + c.measureText('Ben').width, 122, 44, 800, C.amarelo, -1);
  const data = diaDoFlyer(dia);
  c.font = `700 30px ${FONTE}`;
  c.letterSpacing = '0px';
  const lData = c.measureText(data).width + 56;
  caixa(LARGURA - 72 - lData, 76, lData, 64, 32, 'rgba(255, 255, 255, 0.14)');
  escrever(data, LARGURA - 72 - lData + 28, 119, 30, 700, C.branco);

  // O recado
  escrever('HOJE É DIA DE', 76, 254, 40, 700, C.amarelo, 3);
  escrever('TODOS', 66, 408, 168, 900, C.branco, -4);
  escrever('NA URA', 66, 566, 168, 900, C.amarelo, -4);
  escrever('O time inteiro está liberado.', 76, 652, 42, 700, C.branco, -0.5);
  escrever('Hoje não precisa ter batido a meta.', 76, 706, 36, 500, C.claro);

  // Os três passos
  caixa(56, 762, 968, 378, 36, C.branco);
  passosDoFlyer(meta).forEach((p, i) => {
    const y = 786 + i * 112;
    if (i) caixa(200, y - 3, 784, 2, 1, '#e3eaf6');
    caixa(88, y + 13, 84, 84, 24, i === 2 ? C.amarelo : C.marinho);
    icone(p.icone, 108, y + 33, 44, i === 2 ? C.marinho : C.branco);
    escrever(p.titulo, 200, y + 50, 38, 800, C.texto, -0.5);
    escrever(p.texto, 200, y + 91, 30, 500, C.cinza);
  });

  // O aviso do comunicado e o fecho
  icone('atencao', 76, 1180, 44, C.amarelo);
  escrever('Todas as ligações são acompanhadas.', 140, 1198, 30, 700, C.branco);
  escrever('Desvio de conduta tira da URA pelo resto do mês.', 140, 1238, 28, 500, C.claro);
  escrever('Bora pra cima!', 76, 1310, 44, 900, C.amarelo, -0.5);
}

/** O PNG do que está desenhado. */
export const pngDoFlyer = (tela: HTMLCanvasElement) => new Promise<Blob>((ok, erro) => {
  tela.toBlob((b) => (b ? ok(b) : erro(new Error('a imagem não saiu'))), 'image/png');
});
