import katex from '../vendor/katex/katex.mjs';
import {mathSpans} from './math-spans.mjs';
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Render a presentation copy only. Stored statements, hashes and PDF offsets stay exact.
for(const relative of ['../vendor/katex/katex.min.css','./math-text.css']) {
  const href=new URL(relative,import.meta.url).href;
  if(!document.querySelector(`link[href="${href}"]`)) {
    const link=document.createElement('link');link.rel='stylesheet';link.href=href;document.head.append(link);
  }
}
export function renderMathFormula(tex,displayMode=false,fallback=tex) {
  try {
    return `<span class="math-fragment${displayMode?' math-display':''}">${katex.renderToString(tex,{displayMode,throwOnError:true,trust:false,strict:'ignore',maxExpand:1000,maxSize:20,output:'htmlAndMathml'})}</span>`;
  } catch {
    return '<span class="math-source-fallback" title="LaTeX could not be rendered">'+escape(fallback)+'</span>';
  }
}
export function renderMathText(value) {
  const text=String(value??'');
  // Some PDF spans are standalone formula bodies whose Markdown fences were omitted.
  if(/^\s*\\[A-Za-z]+/.test(text)&&!/(?<!\\)\$/.test(text))return renderMathFormula(text.trim());
  let out='',last=0;
  for(const span of mathSpans(text)) {
    out+=escape(text.slice(last,span.start));
    out+=renderMathFormula(span.tex,span.display);
    last=span.end;
  }
  return out+escape(text.slice(last));
}
