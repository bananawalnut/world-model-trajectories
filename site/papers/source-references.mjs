import {digest, sha256} from '../sdk/hash.mjs';
import {mathSpans} from './math-spans.mjs';

const POLICY = 'wmt.source-references/1';
const MAX_SOURCE = 100000;
const MAX_MENTIONS = 4000;
const DEFINITION_MARK = /^(?:[\s$]|\\(?:[;,! ]|qquad\b|quad\b))*?(?:\\(?:coloneqq|eqqcolon|triangleq)\b|:=)/;
const GREEK = /^\\(?:alpha|beta|gamma|delta|epsilon|theta|lambda|mu|nu|pi|rho|sigma|tau|phi|psi|omega)$/i;
const NAMED = /^\\(mathcal|mathbb|mathfrak|operatorname|textbf|mathrm|mathit|text)\s*\{([^{}]*)\}$/;
const HEAD = /\\(?:mathcal|mathbb|mathfrak|operatorname|textbf|mathrm|mathit|text)\s*\{[^{}]*\}|\\[A-Za-z]+|[A-Za-z][A-Za-z0-9]*/g;
const SUFFIX = /^(?:\s*[_^](?:\{(?:[^{}]|\{[^{}]*\})*\}|\\[A-Za-z]+|[A-Za-z0-9*])){0,2}(?:\s*\([^()\n]*\))?/;

function identity(head, natural = false) {
  const styled = head.match(NAMED);
  if (styled && ['mathcal','mathbb','mathfrak'].includes(styled[1])) {
    const symbol=styled[2].trim();
    return {key:styled[1]+':'+symbol,label:'\\'+styled[1]+'{'+symbol+'}',math:true};
  }
  const label = (styled?.[2] ?? head).trim();
  if (!label) return null;
  if (natural || styled || /^[A-Za-z][A-Za-z0-9]+$/.test(label)) {
    return {key:'name:'+label.toLowerCase().replace(/\s+/g,' '),label,math:!natural};
  }
  return {key:'symbol:'+label,label,math:true};
}

export async function scanSourceReferences(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_SOURCE) {
    throw new Error('Choose a nonempty draft up to 100,000 characters.');
  }
  const sourceHash = await sha256(new TextEncoder().encode(text));
  const math = mathSpans(text);
  const groups = new Map(), mentions = new Map();
  let truncated = false;
  const starts = [0,...Array.from(text.matchAll(/\n/g),m=>m.index+1)];
  const lineAt = offset => {
    let low=0, high=starts.length;
    while (low+1<high) {
      const middle = (low+high) >>> 1;
      if (starts[middle] <= offset) low=middle;
      else high=middle;
    }
    return low+1;
  };
  const add = (term, start, end, role, formula = null) => {
    const id = 'r'+start+'-'+end;
    if (mentions.has(id)) return;
    if (mentions.size >= MAX_MENTIONS) { truncated = true; return; }
    const occurrence = {id,start,end,quote:text.slice(start,end),role,line:lineAt(start),key:term.key,formula};
    if (!groups.has(term.key)) groups.set(term.key,{...term,occurrences:[]});
    groups.get(term.key).occurrences.push(occurrence);
    mentions.set(id,occurrence);
  };

  let cursor = 0, prose = '';
  for (const span of math) {
    prose += text.slice(cursor,span.start) + text.slice(span.start,span.end).replace(/[^\n]/g,' ');
    cursor = span.end;
    let consumed = 0;
    for (const token of span.tex.matchAll(HEAD)) {
      if (token.index < consumed) continue;
      const head = token[0], named = head.match(NAMED);
      if (head.startsWith('\\') && !named && !GREEK.test(head)) continue;
      const suffix = span.tex.slice(token.index+head.length).match(SUFFIX)?.[0] ?? '';
      const start = span.bodyStart+token.index, end = start+head.length+suffix.trimEnd().length;
      const defining = DEFINITION_MARK.test(text.slice(end,end+120));
      if (named && !/^[A-Za-z][A-Za-z0-9]*$/.test(named[2].trim()) && !defining) continue;
      const term = identity(head);
      if (!term) continue;
      consumed = end-span.bodyStart;
      const declaration = /^\s*:\s*[^:\n]{1,100}\\(?:to|rightarrow)\b/.test(span.tex.slice(consumed));
      const role = defining ? 'definition' : declaration ? 'declaration' : suffix.includes('(') ? 'application' : 'mention';
      add(term,start,end,role,{start:span.start,end:span.end});
    }
  }
  prose += text.slice(cursor);

  // Explicit prose introductions seed the follow-up lexical scan.
  for (const match of prose.matchAll(/\b(?:define|denote|call)\s+([\p{L}][\p{L}\p{N}-]*(?:[ \t]+[\p{L}][\p{L}\p{N}-]*){0,3})[ \t]+(?:as|by)\b/giu)) {
    const phrase = match[1], start = match.index+match[0].indexOf(phrase);
    add(identity(phrase,true),start,start+phrase.length,'introduction');
  }
  // Candidate proper names only. A person, place, title or institution can
  // share this shape, so the UI asks the reader to check the reference.
  for (const match of prose.matchAll(/\b(?:[A-Z]\.[ \t]*){1,3}[A-Z][a-z]{2,}\b|\b[A-Z][a-z]{2,}(?:[ \t]+[A-Z][a-z]{2,}){1,3}\b|\b[A-Z]{2,8}\b/g)) {
    if (match[0].length>1) add(identity(match[0],true),match.index,match.index+match[0].length,'entity');
  }
  const knownNames = [...groups.values()].filter(group =>
    group.key.startsWith('name:') && group.occurrences.some(o=>['definition','introduction','entity','declaration'].includes(o.role)));
  for (const group of knownNames) {
    const needle = group.label.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&');
    const pattern = new RegExp('(?<![\\p{L}\\p{N}_])'+needle+'(?![\\p{L}\\p{N}_])','giu');
    for (const match of prose.matchAll(pattern)) add(group,match.index,match.index+match[0].length,'mention');
  }
  const entries = [...groups.values()].map(group => {
    const occurrences = group.occurrences.sort((a,b)=>a.start-b.start || b.end-a.end);
    const definitions = occurrences.filter(o=>o.role==='definition'||o.role==='declaration');
    const introductions = occurrences.filter(o=>o.role==='introduction');
    const entities = occurrences.filter(o=>o.role==='entity');
    const kind = definitions.length || introductions.length ? 'definition' : entities.length ? 'entity' : 'symbol';
    const anchors = definitions.length ? definitions : introductions.length ? introductions : entities.slice(0,1);
    const usable = occurrences.filter(o=>!anchors.some(anchor=>anchor.id===o.id));
    const label = [...definitions,...introductions,...entities][0]?.quote.match(NAMED)?.[2] ?? group.label;
    return {...group,label,kind,anchors:anchors.map(o=>o.id),uses:usable.map(o=>o.id)};
  });
  entries.sort((a,b)=>a.occurrences[0].start-b.occurrences[0].start);
  return {format:POLICY,sourceHash,entries,mentions,truncated,reviewKey:await digest('source-reference-review',{sourceHash,policy:POLICY})};
}

export function suggestedReference(entry, occurrenceId) {
  return entry.anchors.length === 1 && entry.anchors[0] !== occurrenceId ? entry.anchors[0] : null;
}
