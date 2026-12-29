/** [NOVO] Botão do flyer "todos na URA": abre a imagem (copiar ou baixar) e o texto que vai junto. */

import { Check, Copy, Download, ImageIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLiberadosUra } from '../dados';
import { ALTURA, desenharFlyer, diaDoFlyer, LARGURA, pngDoFlyer, textoDoFlyer } from '../flyer-ura';
import { Botao } from '../ui/base';
import { Dialogo } from '../ui/dialogo';
import { BalaoWhatsapp } from './BalaoWhatsapp';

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
  const [copiado, setCopiado] = useState<'imagem' | 'texto' | null>(null);
  // Na própria janela: o aviso rápido do painel ficaria atrás dela.
  const [erro, setErro] = useState<string | null>(null);
  const texto = textoDoFlyer(dia, meta);
  useEffect(() => {
    if (!tela.current) return;
    desenharFlyer(tela.current, { dia, meta }).then(() => setPronto(true), (e: Error) => setErro(`O flyer não saiu: ${e.message}.`));
  }, [dia, meta]);

  const copiar = async (oque: 'imagem' | 'texto') => {
    setErro(null);
    try {
      // a promessa vai direto no ClipboardItem: o navegador só aceita copiar no próprio clique
      if (oque === 'imagem') await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngDoFlyer(tela.current!) })]);
      else await navigator.clipboard.writeText(texto);
      setCopiado(oque);
      setTimeout(() => setCopiado((c) => (c === oque ? null : c)), 2000);
    } catch {
      setErro(oque === 'imagem' ? 'Este navegador não deixou copiar a imagem: use "Baixar".' : 'Não deu para copiar: selecione o texto e copie à mão.');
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
      setErro(`O flyer não saiu: ${(e as Error).message}.`);
    }
  };
  const icone = (oque: 'imagem' | 'texto') => (copiado === oque ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />);
  return (
    <Dialogo titulo="Flyer: todos na URA" largura={880} fechar={fechar} rodape={<Botao variante="fantasma" onClick={fechar}>Fechar</Botao>}>
      {erro && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">{erro}</p>}
      <div className="grid items-start gap-6 md:grid-cols-2">
        <div className="grid min-w-0 gap-3">
          <canvas ref={tela} width={LARGURA} height={ALTURA} role="img" aria-label={`Flyer de ${diaDoFlyer(dia)}: hoje é dia de todos na URA, o time inteiro está liberado.`}
            className="mx-auto block max-h-[60vh] max-w-full rounded-xl" />
          <div className="flex flex-wrap justify-center gap-2">
            <Botao icone={icone('imagem')} disabled={!pronto} onClick={() => copiar('imagem')}>{copiado === 'imagem' ? 'Copiada' : 'Copiar imagem'}</Botao>
            <Botao variante="secundario" icone={<Download className="size-4" aria-hidden />} disabled={!pronto} onClick={baixar}>Baixar</Botao>
          </div>
        </div>
        <div className="grid min-w-0 gap-3">
          <BalaoWhatsapp texto={texto} />
          <div className="flex justify-center">
            <Botao icone={icone('texto')} onClick={() => copiar('texto')}>{copiado === 'texto' ? 'Copiado' : 'Copiar texto'}</Botao>
          </div>
        </div>
      </div>
    </Dialogo>
  );
}
