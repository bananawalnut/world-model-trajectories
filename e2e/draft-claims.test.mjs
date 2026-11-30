import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {scanDraftClaims} from '../site/papers/draft-claims.mjs';
import {mathSpans} from '../site/papers/math-spans.mjs';
import {scanSourceReferences} from '../site/papers/source-references.mjs';
import katex from '../site/vendor/katex/katex.mjs';

test('public example keeps a wrapped equality, condition, definitions and labeled results intact',async()=>{
  const text=await readFile(new URL('../site/papers/source-reader-example.md',import.meta.url),'utf8');
  const spans=mathSpans(text);
  for(const span of spans){
    assert.match(katex.renderToString(span.tex,{displayMode:span.display,throwOnError:true,trust:false}),/class="katex"/);
  }
  const {items,truncated}=scanDraftClaims(text,spans);
  assert.equal(truncated,false);
  for(const item of items){
    assert.equal(item.quote,text.slice(item.start,item.end));
    for(const span of spans)assert(!(span.start<item.start&&item.start<span.end || span.start<item.end&&item.end<span.end));
  }
  assert(items.some(item=>/only if the sensor\npasses/.test(item.quote)));
  assert(items.some(item=>/r_s\(v\) =\n\\operatorname\{reference\}_s\(v\)/.test(item.quote)));
  assert(items.some(item=>item.kind==='Definition'&&/^\$Adjust_s\(v\)\$.*after calibration\.$/.test(item.quote)));
  assert(items.some(item=>item.kind==='Theorem'&&/^Theorem 1\.\nIf every station/.test(item.quote)));
  assert(items.some(item=>item.kind==='Corollary'&&/^Corollary 1\.\nIf a single station/.test(item.quote)));
  assert(items.some(item=>item.kind==='Question'&&/drift/.test(item.quote)));
  const reference=await scanSourceReferences(text);
  const loss=reference.entries.find(x=>x.key==='mathcal:L');
  assert.equal(loss.anchors.length,1);
  assert(loss.occurrences.some(o=>o.quote==='\\mathcal{ L }'));
});

test('preserves a condition attached to display math and separates the next reasoning passage',()=>{
  const draft='If the calibration passes, let $$L=0.$$\n*I posit a different range.*\n\nTheorem 2.\n\nIf A holds, B follows.';
  const {items}=scanDraftClaims(draft);
  assert.deepEqual(items.map(x=>x.quote),[
    'If the calibration passes, let $$L=0.$$',
    '*I posit a different range.*',
    'Theorem 2.\n\nIf A holds, B follows.'
  ]);
});
