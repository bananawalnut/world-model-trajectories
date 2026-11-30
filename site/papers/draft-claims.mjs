import {mathSpans} from './math-spans.mjs';

const label = /^(axiom|assumption|definition|hypothesis|lemma|theorem|corollary|proposition)\s*(?:\d+(?:\.\d+)*)?\s*[.:]?(?=\s|$)/i;
const bareLabel = /^(?:axiom|assumption|definition|hypothesis|lemma|theorem|corollary|proposition)\s*(?:\d+(?:\.\d+)*)?\s*[.:]?$/i;
const definition = /\\(?:coloneqq|eqqcolon|triangleq)\b|:=|\b(?:define|denote)\b.+\b(?:as|by)\b/i;
const limit = 256;

function classify(quote) {
  const plain=quote.replace(/^[*>#\s-]+/,'');
  const named=plain.match(label);
  if(named)return named[1][0].toUpperCase()+named[1].slice(1).toLowerCase();
  if(/\?\s*\**$/.test(plain)||/^Q\d+[.:]/i.test(plain))return 'Question';
  if(definition.test(plain))return 'Definition';
  if(/\b(?:i posit|we posit|conjecture)\b/i.test(plain))return 'Hypothesis';
  if(/^(?:then\b|therefore\b|it follows\b|by\b)/i.test(plain))return 'Reasoning step';
  return 'Candidate passage';
}

export function scanDraftClaims(text, spans=mathSpans(text)) {
  // Hide math for boundary discovery only. The returned quotes are exact
  // manuscript slices, including any original line breaks and delimiters.
  let masked='', last=0;
  for(const span of spans){
    masked+=text.slice(last,span.start)+'x'.repeat(span.end-span.start);
    last=span.end;
  }
  masked+=text.slice(last);

  const boundaries=[0,text.length];
  for(const match of masked.matchAll(/\r?\n[ \t]*\r?\n/g))boundaries.push(match.index,match.index+match[0].length);
  for(const match of masked.matchAll(/^[ \t]*(?:-{3,}|#{1,6}[ \t].*)[ \t]*$/gm)){
    boundaries.push(match.index,match.index+match[0].length);
  }
  for(const match of masked.matchAll(/^[ \t]*(?:(?:axiom|assumption|definition|hypothesis|lemma|theorem|corollary|proposition)[ \t]+\d+(?:\.\d+)*[.:]|[-*][ \t]+)/gim)){
    // Standalone labels and list entries begin a new passage.
    boundaries.push(match.index);
  }
  for(let i=1;i<spans.length;i++){
    const before=spans[i-1],after=spans[i],gap=text.slice(before.end,after.start);
    if(before.display && after.display && /\r?\n/.test(gap) && !gap.trim())boundaries.push(after.start);
  }
  for(const span of spans){
    if(!span.display)continue;
    const before=masked.slice(0,span.start);
    const previousLine=before.match(/([^\r\n]+)\r?\n[ \t]*$/)?.[1]?.trim();
    if(previousLine && /[.!?]$/.test(previousLine) && !bareLabel.test(previousLine))boundaries.push(span.start);
    const after=text.slice(span.end,span.end+120);
    const afterMasked=masked.slice(span.end,span.end+120);
    if(/^[ \t]*\r?\n[ \t]*\*?(?:I posit|We posit|Then|Thus|Therefore|Let|Now)\b/i.test(after) ||
      /^[ \t]*\r?\n[ \t]*x+ (?:represents|denotes|means|is|are)\b/i.test(afterMasked))boundaries.push(span.end);
  }

  const cuts=[...new Set(boundaries)].sort((a,b)=>a-b), ranges=[];
  for(let i=1;i<cuts.length;i++){
    const raw=text.slice(cuts[i-1],cuts[i]),quote=raw.trim();
    if(!quote||/^(?:-{3,}|#{1,6}[^\n]*|<!--[\s\S]*-->)$/.test(quote)||/^\(?\s*TODO\b/i.test(quote))continue;
    const start=cuts[i-1]+raw.indexOf(quote),end=start+quote.length;
    const prior=ranges.at(-1);
    if(prior && bareLabel.test(text.slice(prior.start,prior.end)) && !label.test(quote))prior.end=end;
    else ranges.push({start,end});
  }
  const items=ranges.slice(0,limit).map(({start,end})=>{
    const quote=text.slice(start,end);
    return {id:'p'+start+'-'+end,start,end,quote,kind:classify(quote),line:text.slice(0,start).split('\n').length};
  });
  return {items,truncated:ranges.length>limit};
}
