import { ArrowRightLeft, RotateCcw } from 'lucide-react';
import { useRetomarRodizio, useTransferirUraAtivo } from '../dados';
import type { SaudeRodizio } from '../tipos';
import { Botao } from '../ui/base';
import { useRetorno } from '../ui/retorno';
import { usePode } from '../sessao';

/**
 * Botão "Alocar Todos no Ativo": confirma com os números do backend e mostra o resultado.
 * Depois, todos ficam no Ativo até "Retomar rodízio da URA" (o mesmo lugar vira esse botão).
 */
export function AlocarTodosNoAtivo({ r }: { r: SaudeRodizio }) {
  const alocar = useTransferirUraAtivo();
  const retomar = useRetomarRodizio();
  const { confirmar } = useRetorno();
  const pode = usePode('supervisor');
  const t = r.transferenciaUraAtivo;
  const ret = r.retencaoAtivo;
  const elegiveis = t?.elegiveis ?? 0;

  if (!pode) return null;
  if (ret?.ativa) {
    const voltam = ret.elegiveisParaVoltar;
    const clicarRetomar = async () => {
      const ok = await confirmar({
        titulo: 'Retomar o rodízio da URA?',
        texto: voltam == null
          ? <p>O rodízio volta ao normal: quem atender no Ativo sobe para a URA (sem a lista do dia do roteador, ninguém é movido agora).</p>
          : <p><b>{voltam} operador(es)</b> que venderam hoje ou bateram a meta ontem voltam para a URA agora. Os outros ficam no Ativo e o rodízio segue normal.</p>,
        confirmar: 'Retomar rodízio',
      });
      if (ok) retomar.mutate();
    };
    return (
      <Botao variante="primario" icone={<RotateCcw className="size-4" />} carregando={retomar.isPending} disabled={retomar.isPending} onClick={clicarRetomar}>
        Retomar rodízio da URA{voltam ? ` (${voltam})` : ''}
      </Botao>
    );
  }

  const clicar = async () => {
    const ok = await confirmar({
      titulo: `Mover ${elegiveis} operador(es) da URA para o Ativo?`,
      texto: (
        <>
          <p>{t?.fixos ?? 0} fixo(s) serão mantidos na URA. Cada um volta ao seu grupo do Ativo.</p>
          <p className="mt-2 font-semibold">Eles ficam no Ativo até alguém clicar em "Retomar rodízio da URA" (inclusive amanhã): nem o rodízio nem venda nova sobem ninguém.</p>
          {t?.uraCheiaLigada && <p className="mt-2 font-semibold">A URA cheia está ligada e será desligada junto.</p>}
        </>
      ),
      confirmar: 'Alocar no Ativo',
      perigo: true,
    });
    if (ok) alocar.mutate();
  };
  return (
    <Botao variante="perigo" icone={<ArrowRightLeft className="size-4" />} carregando={alocar.isPending} disabled={!elegiveis || alocar.isPending}
      title={elegiveis ? undefined : 'Ninguém elegível: só fixos (ou ninguém) na URA.'} onClick={clicar}>
      Alocar Todos no Ativo{elegiveis ? ` (${elegiveis})` : ''}
    </Botao>
  );
}
