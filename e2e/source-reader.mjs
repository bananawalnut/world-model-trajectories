import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mathSpans} from '../site/papers/math-spans.mjs';
import {scanDraftClaims} from '../site/papers/draft-claims.mjs';

const base=process.env.BASE||'http://127.0.0.1:8799/';
const browser=await chromium.launch({headless:true,...(process.env.PW_CHANNEL?{channel:process.env.PW_CHANNEL}:{})});
try{
  const page=await browser.newPage({viewport:{width:1440,height:950}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(new URL('paper-reader.html',base).href);
  const root=page.locator('#source-reference-reader');
  await page.getByRole('button',{name:'Load synthetic calibration example'}).click();
  await root.locator('.reference-text .katex').last().waitFor({state:'attached'});
  const draft=await readFile(new URL('../site/papers/source-reader-example.md',import.meta.url),'utf8');
  const spans=mathSpans(draft),{items}=scanDraftClaims(draft,spans);
  assert.deepEqual(await root.locator('.reference-text annotation').allTextContents(),spans.map(span=>span.tex));
  await root.getByRole('button',{name:'Claims',exact:true}).click();
  assert.deepEqual(await root.locator('.reference-claim-quote').allTextContents(),items.map(claim=>claim.quote));
  const theorem=items.find(claim=>claim.kind==='Theorem');
  await root.getByRole('button',{name:'Theorem · line '+theorem.line}).click();
  assert.equal(await root.locator('.reference-text mark').textContent(),theorem.quote);
  assert.equal(await root.locator('.math-source-fallback').count(),0);
  // Verify unsupported math falls back to the full source, including delimiters.
  const bad='$\\missingMacro{x}$';
  await root.locator('input[type=file]').setInputFiles({name:'Unsupported.md',mimeType:'text/markdown',buffer:Buffer.from('The draft keeps '+bad+'.')});
  assert.equal(await root.locator('.reference-text .math-source-fallback').textContent(),bad);
  assert.deepEqual(errors,[]);
  console.log('PASS synthetic reader: exact source/KaTeX, claim labels and focus, and literal fallback.');
}finally{await browser.close();}
