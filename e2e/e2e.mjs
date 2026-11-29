import {guardSolverInput,assertOwnedSolverInput} from './solver-input-guard.mjs';
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:8791/';
const PEN_NOFLY = JSON.stringify({
  claims: [{
    id: 'c_pen_nofly', source: 'Penguins cannot fly.', weight: 3,
    formula: { op: 'forall', vars: [{ name: 'x', sort: 'Thing' }],
      body: { op: 'imp',
        a: { op: 'pred', name: 'Penguin', args: [{ t: 'var', name: 'x' }] },
        b: { op: 'not', x: { op: 'pred', name: 'Flies', args: [{ t: 'var', name: 'x' }] } } } } }]
});

const browser = await chromium.launch({ ...(process.env.PW_CHANNEL?{channel:process.env.PW_CHANNEL}:{}),headless:true });
const page = await browser.newPage();
await guardSolverInput(page);
// Hold back the real isolation service worker on the first document. Wasm
// instantiation can finish before SAB is exposed; that must not mean ready.
await page.addInitScript(() => {
  window.coi = {shouldRegister: () => sessionStorage.getItem('wmt.test.allowIsolation') === 'yes'};
  // Deliver registration after activation/claim, as can happen on a busy
  // runner. A late updatefound listener cannot recover this ordering.
  if(!crossOriginIsolated && navigator.serviceWorker) {
    const register=navigator.serviceWorker.register.bind(navigator.serviceWorker);
    navigator.serviceWorker.register=async (...args) => {
      const registration=await register(...args);
      if(!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
      sessionStorage.setItem('wmt.test.claimBeforeCallback','yes');
      return registration;
    };
  }
});
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });

function fail(msg) { console.log('FAIL: ' + msg); if (errs.length) console.log(errs.join('\n')); process.exit(1); }

await page.goto(BASE, { waitUntil: 'load' });
await page.waitForFunction(() => document.querySelector('#z3')?.classList.contains('rdy') || /Waiting for browser isolation/.test(document.querySelector('#z3')?.textContent || ''), null, { timeout: 30000 });
const beforeIsolation = await page.evaluate(() => ({isolated:crossOriginIsolated,sab:typeof SharedArrayBuffer,ready:document.querySelector('#z3').classList.contains('rdy'),calls:globalThis.__wmtOwnedSmtCalls??0}));
if (beforeIsolation.isolated || beforeIsolation.sab !== 'undefined') fail('startup regression needs an initially unisolated page');
if (beforeIsolation.ready || beforeIsolation.calls) fail('unisolated document advertised solver readiness or started a solve');
if (!(await page.locator('#seed').isDisabled())) fail('unisolated page must disable solver actions');
if (errs.length) fail('unisolated startup threw an error');
const workerGuard = await page.evaluate(() => new Promise((resolve,reject) => {
  const worker = new Worker(new URL('papers/worker.js',location.href));
  const timer = setTimeout(() => {worker.terminate();reject(Error('worker guard timed out'));},30000);
  worker.onerror = event => {clearTimeout(timer);worker.terminate();reject(Error(event.message));};
  worker.onmessage = event => {clearTimeout(timer);worker.terminate();resolve(event.data);};
  worker.postMessage({action:'consistency',payload:{ir:{sorts:[],preds:[],funcs:[],claims:[]}},limits:{}});
}));
if(workerGuard.ok || workerGuard.code !== 'unsupported' || !/cross-origin isolation/.test(workerGuard.error)) fail('nonisolated SDK worker must refuse solving explicitly');
console.log('· startup capabilities: '+JSON.stringify(beforeIsolation)+'; SDK worker refused unsupported solve');
await page.evaluate(() => sessionStorage.setItem('wmt.test.allowIsolation','yes'));
await page.reload({waitUntil:'load'});
// Z3 loads ~34MB wasm — be patient.
await page.waitForFunction(() => crossOriginIsolated && typeof SharedArrayBuffer === 'function' && /Z3 ready/.test(document.querySelector('#z3')?.textContent || ''), null, { timeout: 180000 }).catch(() => fail('isolated Z3 never became ready'));
console.log('· delayed isolation: no premature readiness/solve; service-worker reload enables real Z3');
if(await page.evaluate(() => sessionStorage.getItem('wmt.test.claimBeforeCallback')) !== 'yes') fail('late registration callback regression did not run');
console.log('· Z3 ready');

// 1. consistent trajectory
await page.click('#seed');
await page.waitForFunction(() => /coherent/i.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('seed demo did not reach "coherent"'));
const claimN = await page.$$eval('#claims .claim', (e) => e.length);
if (claimN !== 3) fail('expected 3 seeded claims, got ' + claimN);
// forced consequences fill #field asynchronously after "coherent" shows
await page.waitForFunction(() => /because/.test(document.querySelector('#field')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('forced consequence + "because" witness never rendered'));
{
  const fld = await page.$eval('#field', (e) => e.textContent);
  if (!/Flies/.test(fld)) fail('expected Flies(tweety) forced, got ' + fld.slice(0, 140));
}
console.log('· consistent: 3 claims, forced consequence shown');

// 2. introduce the contradiction via the IR loop
await page.evaluate(() => { document.querySelector('#loop').open = true; });
await page.fill('#json', PEN_NOFLY);
await page.click('#ingest');
await page.waitForFunction(() => /inconsistent/i.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('did not reach "inconsistent" after adding pen_nofly'));

const field = await page.$eval('#field', (e) => e.innerHTML);
const hasSvg = (await page.$$('#field svg')).length >= 1;
if (!hasSvg) fail('no conflict SVG rendered');
if (!/Position\s*A/.test(field)) fail('no Position cards rendered');
if (!/irreducible disagreement|conflict 1/.test(field)) fail('no irreducible-disagreement listing');
if (!/★|Optimal repair/i.test(field)) fail('no optimal repair shown');
// dialectical colouring reached the claims
const colored = await page.$$eval('#claims .claim', (els) =>
  els.filter((e) => /necessary|contested|defeated/.test(e.className)).length);
if (colored < 4) fail('claims not dialectically coloured, got ' + colored);
console.log('· inconsistent: SVG + positions + disagreements + optimal repair + coloured claims');

// 3. Collective conflicts and acceptance across maximal coherent positions.
{
  const svgs = (await page.$$('#field svg')).length;
  if (svgs < 2) fail('expected conflict views, got ' + svgs);
  if (await page.$('svg[aria-label="attack graph"]')) fail('pair co-membership must not be rendered as binary attacks');
  const f = await page.$eval('#field', (e) => e.textContent);
  if (!/Collective conflicts/.test(f)) fail('no collective-conflict section');
  if (!/skeptical/.test(f) || !/contested/.test(f) || !/defeated/.test(f)) fail('no acceptance summary');
  if (!/Pair co-membership is not a binary attack/.test(f)) fail('collective-conflict semantics note missing');
}
console.log('· collective conflicts: whole groups + skeptical/contested/defeated; no false binary attacks');

// 3b. defeasible reading (Increment E): the penguin is a default with a
//     more-specific exception, NOT a contradiction. One click reframes it.
if (await page.$('#triage')) fail('conflict-triage (off-tab) must not appear without an OpenRouter key');
if (!(await page.$('#asdefaults'))) fail('defeasible affordance missing on a rule conflict');
await page.click('#asdefaults');
await page.waitForFunction(() => /default was overridden/i.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('treating rules as defaults did not reframe the contradiction'));
await page.waitForFunction(() => /Defaults overridden/.test(document.querySelector('#field')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('overridden-defaults section never rendered'));
{
  const f = await page.$eval('#field', (e) => e.textContent);
  if (!/Defaults overridden/.test(f)) fail('no overridden-defaults section');
  if (!/birds fly/.test(f)) fail('the general rule (birds fly) should be the overridden default: ' + f.slice(0, 160));
  if (!/Held position|preferred subtheory/.test(f)) fail('no held-position / preferred-subtheory shown');
}
console.log('· defeasible: rule conflict reframed as a default overridden (Poole+Brewka, Z3-checked)');
// revert to the strict (inconsistent) reading so the rest of the flow
// stands. Each toggle re-renders #claims, so click one, wait for the
// checked-count to drop, repeat — never iterate a stale NodeList.
for (let g = 0; g < 12; g++) {
  const n = await page.$$eval('#claims input[data-d]:checked', (e) => e.length);
  if (n === 0) break;
  await page.click('#claims input[data-d]:checked');
  await page.waitForFunction((prev) => document.querySelectorAll('#claims input[data-d]:checked').length < prev, n, { timeout: 90000 }).catch(() => fail('default toggle did not take'));
}
await page.waitForFunction(() => /inconsistent/i.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('unchecking defaults did not restore the strict inconsistent reading'));
console.log('· defeasible revert: strict reading restored (defaults never paper over real conflicts)');

// 4. forkable trajectory tree (Increment C): save this (inconsistent)
//    state as a branch, deterministic from a cleared tree.
await page.evaluate(() => { try { localStorage.removeItem('wmt.tree.v2'); } catch (_) {} });
await page.fill('#branchname', 'in-conflict');
await page.click('#savebranch');
await page.waitForFunction(() => document.querySelectorAll('#branches .bnode').length === 1, null, { timeout: 5000 }).catch(() => fail('branch was not saved'));

// 5. adopt the optimal repair → back to coherent
await page.click('#applyrep');
await page.waitForFunction(() => /coherent/i.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('optimal-repair did not restore coherence'));
console.log('· optimal repair restores coherence');

// 6. save the repaired state, then compare the two branches side by side
await page.fill('#branchname', 'repaired');
await page.click('#savebranch');
await page.waitForFunction(() => document.querySelectorAll('#branches .bnode').length === 2, null, { timeout: 5000 }).catch(() => fail('second branch was not saved'));
await page.$$eval('#branches button[data-b="cmp"]', (bs) => bs.forEach((b) => b.click()));
{
  const cmp = await page.$eval('#cmp', (e) => e.textContent);
  if (!/Branch compare/.test(cmp)) fail('compare view did not render');
  if (!/inconsistent/.test(cmp) || !/coherent/.test(cmp)) fail('compare did not contrast the two branch summaries: ' + cmp.slice(0, 160));
  if (!/only in|reformulated|toggled/.test(cmp)) fail('compare did not show a claim-set delta');
}
console.log('· trajectory tree: fork + switch + side-by-side branch compare');

// 7. OpenRouter auto-formalize seam present, and the key-less path is
//    honest: it surfaces a clear message and makes NO network call.
//    (The live LLM round-trip is the external seam — deliberately not
//    asserted here; it needs a real key + service.)
await page.evaluate(() => { document.querySelector('#loop').open = true; });
if (!(await page.$('#autoform'))) fail('auto-formalize control missing');
let netHit = false;
page.on('request', (rq) => { if (/openrouter\.ai/.test(rq.url())) netHit = true; });
await page.fill('#orkey', '');
await page.fill('#nl', 'Some claim.');
await page.click('#autoform');
await page.waitForFunction(() => /OpenRouter API key/.test(document.querySelector('#orstat')?.textContent || ''), null, { timeout: 5000 }).catch(() => fail('key-less auto-formalize did not surface an honest error'));
if (netHit) fail('key-less auto-formalize must not call OpenRouter');
console.log('· auto-formalize: present; key-less path honest and offline');

// 8. the worked knowledge base (demonstrate depth): resets, loads a
//    non-toy KB with three overlapping conflicts + several positions.
await page.click('#scenario');
await page.waitForFunction(() => /inconsistent/i.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('worked KB did not reach inconsistent'));
await page.waitForFunction(() => /Collective conflicts/.test(document.querySelector('#field')?.textContent || ''), null, { timeout: 90000 }).catch(() => fail('worked KB lattice did not render'));
{
  const claimN = await page.$$eval('#claims .claim', (e) => e.length);
  if (claimN !== 9) fail('worked KB should reset to its 9 claims, got ' + claimN);
  const f = await page.$eval('#field', (e) => e.textContent);
  const conflicts = (f.match(/conflict \d+:/g) || []).length;
  if (conflicts < 3) fail('worked KB must show ≥3 irreducible disagreements, got ' + conflicts);
  const positions = (f.match(/Position [A-Z]/g) || []).length;
  if (positions < 3) fail('worked KB must show ≥3 coherent positions, got ' + positions);
  if (!/skeptical/.test(f)) fail('worked KB coherent-position acceptance summary missing');
}
console.log('· worked KB: reset + 9 claims + ≥3 conflicts + ≥3 positions + coherent-position acceptance');

if (errs.length) fail('console/page errors:\n' + errs.join('\n'));
await assertOwnedSolverInput(page,{minimumCalls:2});
console.log('PASS — full real-browser stack verified (wasm core + Z3-wasm + DOM + lattice + seam)');
await browser.close();
process.exit(0);
