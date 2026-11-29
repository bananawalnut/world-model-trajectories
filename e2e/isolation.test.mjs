import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../site/coi-serviceworker.min.js',import.meta.url),'utf8');
const workerUrl='https://example.test/coi-serviceworker.min.js';
function document({controlled=false,isolated=false,register=true,controllerUrl=workerUrl}={}) {
  let reloads=0;
  const events=new Map();
  const controller={scriptURL:controllerUrl,postMessage(){}};
  // Deliberately never resolve registration: recovery cannot depend on that
  // callback observing updatefound before activation/claim.
  const serviceWorker={controller:controlled?controller:null,register:()=>new Promise(()=>{}),addEventListener:(event,fn)=>events.set(event,fn)};
  const window={crossOriginIsolated:isolated,isSecureContext:true,coi:{shouldRegister:()=>register},location:{reload:()=>reloads++}};
  const document={currentScript:{src:workerUrl}};window.document=document;
  runInNewContext(source,{window,navigator:{serviceWorker},document,console:{log(){},error(){}}});
  return {reloads:()=>reloads,claim(){serviceWorker.controller=controller;events.get('controllerchange')?.();}};
}
test('controller claim recovers isolation without a registration callback',()=>{
  const page=document();assert.equal(page.reloads(),0);page.claim();assert.equal(page.reloads(),1);
  page.claim();assert.equal(page.reloads(),1,'duplicate control events must not duplicate reloads');
});
test('already controlling isolation worker triggers the missing reload',()=>{
  assert.equal(document({controlled:true}).reloads(),1);
});
test('isolation recovery honors disabled registration and isolated documents',()=>{
  for(const options of [{register:false},{isolated:true}]) {
    const page=document({...options,controlled:true});page.claim();assert.equal(page.reloads(),0);
  }
});
test('an unrelated service worker cannot cause an isolation reload loop',()=>{
  const page=document({controlled:true,controllerUrl:'https://example.test/other-worker.js'});
  page.claim();assert.equal(page.reloads(),0);
});
