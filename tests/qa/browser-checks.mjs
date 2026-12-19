// Run from the root of StageForge after npm run build:web. Requires installed Chrome.
// Uses a loopback preview, temporary Chrome contexts, and a memory-only file picker.
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

const local = createRequire(resolve('package.json'));
const {chromium} = local('@playwright/test');
const {preview} = await import(pathToFileURL(local.resolve('vite')).href);
const server = await preview({configFile:false,preview:{host:'127.0.0.1',port:42881,strictPort:false,open:false}});
const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/?probe&no-sw';
let browser;
after(async () => {
  try { await browser?.close(); } finally { await server.close(); }
});
browser = await chromium.launch({channel:'chrome',headless:true});
async function newPage(context) {
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(url);
  await page.waitForFunction(() => !!window.stageforgeProbe?.rig);
  return page;
}
async function setup(t) {
  const context=await browser.newContext({viewport:{width:1280,height:900}, serviceWorkers:'block'});
  t.after(() => context.close());
  await context.route('**/*',route => {
    const u = new URL(route.request().url());
    return u.hostname==='127.0.0.1' || ['blob:','data:'].includes(u.protocol) ? route.continue() : route.abort();
  });
  return newPage(context);
}
const button=(root,name) => root.getByRole('button',{name,exact:true});
async function edit(page) {
  const cues=button(page,'Show cues');
  if(await cues.getAttribute('aria-selected')!=='true') await cues.click();
  await page.getByRole('button',{name:/Store cue/i}).click();
  await page.getByTestId('store-next-cue-btn').click();
  await page.locator('main[data-file-dirty="true"]').waitFor();
}
async function files(page) {
  await button(page,'Show files').click();
  const dialog = page.getByRole('dialog',{name:'Show files'});
  await dialog.waitFor();
  return dialog;
}

test('D1 • an older browser save cannot overwrite a later save to the same file', async t => {
  const page=await setup(t);
  await edit(page);
  await page.evaluate(() => {
    window.commits=[];
    window.opens=0;
    const handle = {
      name:'same.stageforge.show.json',
      async isSameEntry(other){return other === handle;},
      async createWritable(){
        const seq=++window.opens;
        if(seq===1) await new Promise(done=>{window.releaseFirst=done;});
        let body;
        return {
          async write(data){body=typeof data==='string'?data:await data.text();},
          async close(){window.commits.push({seq,cues:JSON.parse(body).cues.length});},
          async abort(){window.didAbort=true;}
        };
      }
    };
    window.showSaveFilePicker=async()=>handle;
  });
  let modal = await files(page);
  await button(modal,'Save show JSON').click();
  await page.waitForFunction(()=>!!window.releaseFirst);
  await button(modal,'Close Show files').click();
  await edit(page);
  modal=await files(page);
  await button(modal,'Save show JSON').click();
  // An implementation that serializes saves may hold request 2 until request 1 is released.
  await page.waitForFunction(()=>window.commits.length>0,null,{timeout:4000}).catch(()=>{});
  await page.evaluate(()=>window.releaseFirst());
  await page.waitForFunction(()=>window.commits.some(entry=>entry.seq===2));
  await wait(500);
  const result=await page.evaluate(()=>({commits:window.commits,dirty:document.querySelector('main').dataset.fileDirty}));
  t.diagnostic(JSON.stringify(result));
  assert.equal(result.commits.at(-1).seq,2);
});

test('D2 • opening an unrelated file must preserve an undismissed recovery from a closed tab', async t => {
  const page=await setup(t);
  const context=page.context();
  await edit(page);
  await page.locator('main[data-session-recovery="saved"]').waitFor();
  await page.close();
  const next=await newPage(context);
  await next.getByTestId('session-recovery-banner').waitFor();
  const modal=await files(next);
  const dialogs=[];
  next.on('dialog',async d=>{dialogs.push(d.message());await d.dismiss();});
  await modal.getByLabel('Open show file').setInputFiles(resolve('tests/fixtures/native-authoring-v3.stageforge.show.json'));
  await modal.waitFor({state:'hidden', timeout:10000}).catch(()=>{});
  await wait(750);
  const dbState=await next.evaluate(async()=>{
    const db=await new Promise((ok,fail)=>{
      const r=indexedDB.open('stageforge-session-recovery-v1');
      r.onsuccess=()=>ok(r.result); r.onerror=()=>fail(r.error);
    });
    try{
      return await new Promise((ok,fail)=>{
        const r=db.transaction('snapshots').objectStore('snapshots').getAll();
        r.onsuccess=()=>ok(r.result.map(x=>x.rigName));r.onerror=()=>fail(r.error);
      });
    }finally{db.close();}
  });
  t.diagnostic(JSON.stringify({dialogs,dbState,active:await next.evaluate(()=>window.stageforgeProbe.rig().name)}));
  assert.ok(dbState.includes('Signal Tower Broadcast Rig'),'the prior session was deleted');
});

test('U1 • normal Pre-flight open contains keyboard focus and Escape restores the opener', async t => {
  const page=await setup(t);
  const launcher = page.getByRole('button',{name:/^Pre-flight status:/});
  await launcher.click();
  const panel=page.getByTestId('preflight-panel');
  await panel.waitFor();
  await wait(150);
  const inside=()=>panel.evaluate(el=>el.contains(document.activeElement));
  const onOpen=await inside();
  await page.keyboard.press('Tab');
  const onTab=await inside();
  await page.keyboard.press('Escape');
  await wait(250);
  assert.deepEqual({onOpen,onTab,closed:!await panel.isVisible(),restored:await launcher.evaluate(el=>el===document.activeElement)},
    {onOpen:true,onTab:true,closed:true,restored:true});
});
