'use strict';
/**
 * [NOVO] Vendas por consultor num dia, pelo Carrossel (o mesmo /ranking/vendedores e a mesma métrica
 * do roteador). Adaptador da fonte dos Liberados da URA: para trocar pelo sistema da Benconsig,
 * basta outra classe com `vendasDoDia(dia)` e `fotografar()`.
 *
 * O "ontem" do Carrossel pula o fim de semana (na segunda ele devolve a sexta), mas a URA conta o
 * sábado. Por isso o painel guarda uma foto do ranking "hoje" de cada dia (a última do dia vale):
 *  1. o "ontem" do Carrossel, se for o mesmo dia pedido (a conta mais completa);
 *  2. senão, a foto daquele dia;
 *  3. senão, sem dados (com o motivo).
 * [NOVO] Antes de tudo: a esteira colada hoje (página Esteira manual), se trouxer aquele dia.
 */

const { ArquivoDeEstado } = require('../../utils/persistencia-json');
const { lerJson } = require('../../utils/arquivo-json');
const { dataLocal, horaLocal } = require('../../utils/datas');

const GUARDAR_DIAS = 15;

/** "17/11/2026" → "2026-11-17" (null se não for uma data). */
const deDiaBr = (s) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(s ?? ''));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

class FonteVendasCarrossel {
  /**
   * @param {object} deps
   * @param {{ listarVendas(periodo: 'hoje'|'ontem', opcoes?: object): Promise<{ vendedores: Array<{ nome: string, totalVendas: number }>, diaOntem: string|null }> }} deps.carrossel
   * @param {string} deps.arquivo - as fotos por dia
   * @param {string} deps.fuso
   */
  constructor({ carrossel, arquivo, fuso, logger, agora = () => new Date(), arquivoEsteira = null }) {
    Object.assign(this, { carrossel, fuso, log: logger, agora, arquivoEsteira });
    this.repositorio = new ArquivoDeEstado({ arquivo, logger });
    this.fotos = this.repositorio.carregar()?.fotos ?? {};
  }

  /** Guarda o ranking "hoje" do Carrossel como as vendas do dia (a cada ~10 min). */
  async fotografar() {
    const dia = dataLocal(this.fuso, this.agora());
    let r;
    try {
      r = await this.carrossel.listarVendas('hoje', { permitirFallback: false });
    } catch (e) {
      this.log.debug?.(`Liberados da URA: foto das vendas de hoje não saiu (${e.message}).`);
      return false;
    }
    const vendas = r.vendedores.map((v) => ({ nome: v.nome, valor: v.totalVendas }));
    if (!vendas.length) return false; // sem ninguém (começo do dia): não apaga uma foto boa
    this.fotos[dia] = { em: this.agora().toISOString(), vendas };
    for (const d of Object.keys(this.fotos).sort().slice(0, -GUARDAR_DIAS)) delete this.fotos[d];
    this.repositorio.salvar({ fotos: this.fotos });
    return true;
  }

  /** A esteira colada hoje (o roteador grava; aqui só lê), ou null. */
  esteiraDeHoje() {
    if (!this.arquivoEsteira) return null;
    const { dados } = lerJson(this.arquivoEsteira);
    return dados && dados.coladaNoDia === dataLocal(this.fuso, this.agora()) ? dados : null;
  }

  /**
   * [NOVO] O último dia trabalhado na esteira colada hoje, antes de `diaUra` e não antes de `minimo`
   * (sábado/domingo também, se colaram esse dia). null = segue o dia de sempre.
   */
  diaAnteriorDaEsteira(diaUra, minimo) {
    const dados = this.esteiraDeHoje();
    if (!dados || diaUra !== dataLocal(this.fuso, this.agora())) return null;
    const d = Object.keys(dados.dias || {}).filter((x) => x < diaUra && Object.keys(dados.dias[x] || {}).length).sort().pop();
    return d && d >= minimo ? d : null;
  }

  /** [NOVO] As vendas do dia na esteira colada hoje. */
  daEsteira(dia) {
    const dados = this.esteiraDeHoje();
    if (!dados) return null;
    const doDia = dados.dias?.[dia];
    const vendas = Object.values(doDia || {}).map(({ nome, total }) => ({ nome, valor: Math.round(Number(total) * 100) / 100 }));
    if (!vendas.length) return null;
    const hora = dados.coladaEm ? ` às ${horaLocal(this.fuso, new Date(dados.coladaEm)).slice(0, 5)}` : '';
    return { vendas, origem: `esteira colada${hora} (${dia.split('-').reverse().join('/')})` };
  }

  /** Espera a gravação em andamento (testes e desligamento). */
  aguardar() {
    return this.repositorio.aguardar();
  }

  /**
   * @param {string} dia - AAAA-MM-DD
   * @returns {Promise<{ vendas: Array<{ nome: string, valor: number }>, origem: string } | { vendas: null, motivo: string }>}
   */
  async vendasDoDia(dia) {
    const daEsteira = this.daEsteira(dia);
    if (daEsteira) return daEsteira;
    let motivoCarrossel = null;
    try {
      const r = await this.carrossel.listarVendas('ontem', { permitirFallback: false });
      if (deDiaBr(r.diaOntem) === dia && r.vendedores.length) {
        return { vendas: r.vendedores.map((v) => ({ nome: v.nome, valor: v.totalVendas })), origem: `Carrossel ("ontem" = ${r.diaOntem})` };
      }
      motivoCarrossel = `o "ontem" do Carrossel é ${r.diaOntem ?? 'desconhecido'}${r.vendedores.length ? '' : ' (sem vendas)'}`;
    } catch (e) {
      motivoCarrossel = `Carrossel indisponível (${e.message})`;
    }
    const foto = this.fotos[dia];
    if (foto?.vendas?.length) return { vendas: foto.vendas, origem: `foto do Carrossel de ${dia.split('-').reverse().join('/')} às ${horaLocal(this.fuso, new Date(foto.em)).slice(0, 5)}` };
    return { vendas: null, motivo: `Sem as vendas de ${dia.split('-').reverse().join('/')}: ${motivoCarrossel}, e o painel não guardou a foto daquele dia (estava desligado?).` };
  }
}

module.exports = { FonteVendasCarrossel, deDiaBr };
