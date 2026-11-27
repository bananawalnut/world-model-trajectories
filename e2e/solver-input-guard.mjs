import assert from 'node:assert/strict';

// Instrument the pinned runtime before any page scripts execute, including
// pages reloaded by the cross-origin isolation service worker. No product hook.
export async function guardSolverInput(page) {
  await page.addInitScript(()=>{
    let factory;
    Object.defineProperty(globalThis,'initZ3',{configurable:true,
      get:()=>factory,
      set:raw=>{factory=async(...args)=>{
        const em=await raw(...args),ccall=em.ccall,asyncCall=em.async_call;
        em.ccall=(name,...args)=>{
          if(name==='async_Z3_eval_smtlib2_string'){
            globalThis.__wmtUnsafeStringCalls=(globalThis.__wmtUnsafeStringCalls??0)+1;
            throw new Error('Unsafe temporary-stack SMT input path');
          }
          return ccall(name,...args);
        };
        em.async_call=(fn,...args)=>{
          if(fn===em._async_Z3_eval_smtlib2_string)
            globalThis.__wmtOwnedSmtCalls=(globalThis.__wmtOwnedSmtCalls??0)+1;
          return asyncCall(fn,...args);
        };
        return em;
      };}
    });
  });
}

export async function assertOwnedSolverInput(page,{minimumCalls=1}={}) {
  const counts=await page.evaluate(()=>({owned:globalThis.__wmtOwnedSmtCalls??0,unsafe:globalThis.__wmtUnsafeStringCalls??0}));
  assert.equal(counts.unsafe,0,'No solve may use the temporary-stack string wrapper');
  assert(counts.owned>=minimumCalls,'Real solver calls must go through the shared heap-owned evaluator');
}
