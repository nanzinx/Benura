import { describe, expect, it } from 'vitest';
import { diaDoFlyer, passosDoFlyer } from './flyer-ura';

describe('flyer "todos na URA"', () => {
  it('escreve o dia da semana e a data', () => {
    expect(diaDoFlyer('2026-12-28')).toBe('Segunda-feira, 28/12');
    expect(diaDoFlyer('2027-01-02')).toBe('Sábado, 02/01');
  });

  it('usa a meta configurada', () => {
    expect(passosDoFlyer(60000).at(-1)?.texto).toBe('Venda R$ 60.000 ou mais hoje.');
  });
});
