import { describe, expect, it } from 'vitest';
import { diaDoFlyer, passosDoFlyer, textoDoFlyer } from './flyer-ura';

describe('flyer "todos na URA"', () => {
  it('escreve o dia da semana e a data', () => {
    expect(diaDoFlyer('2026-12-28')).toBe('Segunda-feira, 28/12');
    expect(diaDoFlyer('2027-01-02')).toBe('Sábado, 02/01');
  });

  it('usa a meta configurada', () => {
    expect(passosDoFlyer(60000).at(-1)?.texto).toBe('Venda R$ 60.000 ou mais hoje.');
  });

  it('o texto traz a data, a meta e o aviso das ligações', () => {
    const t = textoDoFlyer('2026-12-29', 60000);
    expect(t).toMatch(/^📢 \*URA — Hoje é dia de TODOS na URA \(29\/12\)\*/);
    expect(t).toContain('*R$ 60.000 ou mais hoje*');
    expect(t).toContain('*banido da URA pelo restante do mês*');
  });
});
