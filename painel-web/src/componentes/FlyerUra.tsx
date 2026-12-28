/** [NOVO] Botão do flyer "todos na URA": abre a prévia da imagem, para copiar ou baixar. */

import { Copy, Download, ImageIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLiberadosUra } from '../dados';
import { ALTURA, desenharFlyer, diaDoFlyer, LARGURA, pngDoFlyer } from '../flyer-ura';
import { Botao } from '../ui/base';
import { Dialogo } from '../ui/dialogo';
import { useRetorno } from '../ui/retorno';

export function BotaoFlyerUra({ destaque = false }: { destaque?: boolean }) {
  const { data: r } = useLiberadosUra(null);
  const [aberto, setAberto] = useState(false);
  if (!r) return null;
  return (
    <>
      <Botao variante={destaque ? 'primario' : 'secundario'} className="min-h-9 py-1.5" icone={<ImageIcon className="size-4" aria-hidden />}
        onClick={() => setAberto(true)}>Flyer: todos na URA</Botao>
      {aberto && <Previa dia={r.hoje} meta={r.config.meta} fechar={() => setAberto(false)} />}
    </>
  );
}

function Previa({ dia, meta, fechar }: { dia: string; meta: number; fechar: () => void }) {
  const tela = useRef<HTMLCanvasElement>(null);
  const [pronto, setPronto] = useState(false);
  const { avisar } = useRetorno();
  useEffect(() => {
    if (!tela.current) return;
    desenharFlyer(tela.current, { dia, meta }).then(() => setPronto(true), (e: Error) => avisar('erro', `O flyer não saiu: ${e.message}.`));
  }, [dia, meta, avisar]);

  const copiar = async () => {
    try {
      // a promessa vai direto no ClipboardItem: o navegador só aceita copiar no próprio clique
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngDoFlyer(tela.current!) })]);
      avisar('ok', 'Flyer copiado: cole no grupo com Ctrl+V.');
      fechar();
    } catch {
      avisar('erro', 'Este navegador não deixou copiar a imagem: use "Baixar".');
      fechar();
    }
  };
  const baixar = async () => {
    try {
      const url = URL.createObjectURL(await pngDoFlyer(tela.current!));
      const a = document.createElement('a');
      a.href = url;
      a.download = `flyer-todos-na-ura-${dia}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      avisar('erro', `O flyer não saiu: ${(e as Error).message}.`);
    }
  };
  return (
    <Dialogo titulo="Flyer: todos na URA" largura={460} fechar={fechar} rodape={(
      <>
        <Botao variante="fantasma" onClick={fechar}>Fechar</Botao>
        <Botao variante="secundario" icone={<Download className="size-4" aria-hidden />} disabled={!pronto} onClick={baixar}>Baixar</Botao>
        <Botao icone={<Copy className="size-4" aria-hidden />} disabled={!pronto} onClick={copiar}>Copiar imagem</Botao>
      </>
    )}>
      <canvas ref={tela} width={LARGURA} height={ALTURA} role="img" aria-label={`Flyer de ${diaDoFlyer(dia)}: hoje é dia de todos na URA, o time inteiro está liberado.`}
        className="mx-auto block max-h-[60vh] max-w-full rounded-xl" />
    </Dialogo>
  );
}
