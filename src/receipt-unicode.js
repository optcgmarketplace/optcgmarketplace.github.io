import { PDFDocument, grayscale } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

// Vite emits the licensed TTF as a same-origin asset, fetched on demand.
const fontUrl = new URL('../node_modules/@expo-google-fonts/noto-sans-jp/400Regular/NotoSansJP_400Regular.ttf', import.meta.url);
let fontBytes;
function loadFont() {
  return fontBytes ??= fetch(fontUrl).then(r => {
    if (!r.ok) throw new Error('Could not load the Japanese receipt font');
    return r.arrayBuffer();
  }).catch(e => { fontBytes = null; throw e; });
}
export async function addUnicodeText(base, lines) {
  const pdf = await PDFDocument.load(await base.arrayBuffer());
  pdf.registerFontkit(fontkit);
  // Subsetting this TTF with fontkit drops visible glyphs in PDFium even though
  // its ToUnicode map still extracts correctly. Embed it intact on this path.
  const font = await pdf.embedFont(await loadFont(), { subset: false });
  const pages = pdf.getPages();
  for (const {page,x,y,size,text,gray,maxWidth} of lines) {
    let label = text;
    if (font.widthOfTextAtSize(label, size) > maxWidth) {
      const chars = Array.from(text); let lo = 0, hi = chars.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (font.widthOfTextAtSize(chars.slice(0, mid).join('') + '…', size) <= maxWidth) lo = mid;
        else hi = mid - 1;
      }
      label = chars.slice(0, lo).join('') + '…';
    }
    pages[page].drawText(label, {x,y,size,font,color:grayscale(gray)});
  }
  return new Blob([await pdf.save({useObjectStreams:false})], {type:'application/pdf'});
}
