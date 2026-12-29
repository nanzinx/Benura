/** O balão do WhatsApp com o texto pronto ("*negrito*" vira <strong>): o comunicado e o texto do flyer. */

import type { ReactNode } from 'react';

const comNegrito = (texto: string) =>
  texto.split(/(\*[^*\n]+\*)/g).map((parte, i) => (parte.startsWith('*') && parte.endsWith('*') && parte.length > 2 ? <strong key={i}>{parte.slice(1, -1)}</strong> : parte));

export function BalaoWhatsapp({ texto, rodape }: { texto: string; rodape?: ReactNode }) {
  return (
    <div className="max-h-[26rem] overflow-y-auto rounded-xl bg-[#e5ddd5] p-3 dark:bg-[#0b141a]">
      <div className="ml-auto max-w-[95%] rounded-lg rounded-tr-none bg-[#d9fdd3] px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap text-slate-900 shadow-sm dark:bg-[#005c4b] dark:text-slate-50">
        {comNegrito(texto)}
        {rodape && <span className="mt-1 block text-right text-[11px] opacity-60">{rodape}</span>}
      </div>
    </div>
  );
}
