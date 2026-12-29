'use strict';
/**
 * [NOVO] Fixos escolhidos no painel (menu do atendente: "Tornar fixo na URA"). Não vira com o dia:
 * vale até alguém tirar. Soma com OPERADORES_FIXOS_URA e EQUIPES_FIXAS_URA e vale por cima deles
 * (`fixo: false` tira dos fixos quem está numa equipe fixa). A trava manual do dia vale por cima daqui.
 *
 * Fica em FIXOS_PAINEL_FILE: o rodízio grava; o roteador (carga do dia) e o painel (Liberados da URA)
 * leem (utils/automacao.js, lerFixosDoPainel). O nome vai junto: se o ramal mudar de dono, não vale.
 */

const { ArquivoDeEstado } = require('../utils/persistencia-json');

class FixosDoPainel {
  /** @param {{ arquivo: string|null, logger: object }} deps */
  constructor({ arquivo, logger }) {
    this.repositorio = arquivo ? new ArquivoDeEstado({ arquivo, logger }) : null;
    const salvo = this.repositorio?.carregar()?.ramais;
    /** @type {Record<string, { fixo: boolean, nome: string|null, equipe: string|null, grupoId: number|null, desde: string, por: string|null }>} */
    this.ramais = salvo && typeof salvo === 'object' ? salvo : {};
  }

  todos() {
    return this.ramais;
  }

  /** Só quem foi posto como fixo pelo painel. */
  de(ramal) {
    const f = this.ramais[String(ramal)];
    return f?.fixo ? f : null;
  }

  async fixar(ramal, { nome = null, equipe = null, grupoId = null, por = null }, agora = new Date()) {
    this.ramais[String(ramal)] = { fixo: true, nome, equipe, grupoId, desde: agora.toISOString(), por };
    await this.gravar();
  }

  /** @param {{ naBase: boolean }} p - fixo também pelo .env ou pela equipe: precisa ficar marcado como fora */
  async tirar(ramal, { nome = null, por = null, naBase = false }, agora = new Date()) {
    if (naBase) this.ramais[String(ramal)] = { fixo: false, nome, equipe: null, grupoId: null, desde: agora.toISOString(), por };
    else delete this.ramais[String(ramal)];
    await this.gravar();
  }

  async gravar() {
    if (!this.repositorio) return;
    this.repositorio.salvar({ ramais: this.ramais });
    await this.repositorio.aguardar();
  }
}

module.exports = { FixosDoPainel };
