// Run from StageForge after npm run desktop:prepare:built. Requires a local Electron binary.
// Uses an isolated Electron profile, mock download items and a temporary Web Lock.
import {test,after,before} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join,dirname,basename} from 'node:path';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
const local = createRequire(resolve('package.json'));
const {_electron:electron} = local('@playwright/test');
let app, page, profile;
before(async()=>{
  profile=await mkdtemp(join(tmpdir(),'stageforge-qa-profile-'));
  app=await electron.launch({executablePath:local('electron'), args:[
    resolve('desktop/build/app'), '--user-data-dir='+profile, '--mute-audio'
  ], timeout:45000});
  page=await app.firstWindow({timeout:45000});
  page.setDefaultTimeout(30000);
  await page.getByRole('button',{name:'Show files',exact:true}).waitFor();
});
after(async()=>{
  if(app) {
    await app.evaluate(({BrowserWindow}) => {
      for(const win of BrowserWindow.getAllWindows()) win.destroy();
    }).catch(()=>{});
    await app.close().catch(()=>{});
  }
  if(profile) {
    const target=await realpath(profile);
    assert.equal(dirname(target),await realpath(tmpdir()));
    assert.match(basename(target),/^stageforge-qa-profile-[a-zA-Z0-9]{6}$/);
    await rm(target,{recursive:true,force:true,maxRetries:5,retryDelay:250});
  }
});

test('T1 • real Desktop download routing must recognize the names sent by capture and controller UI', async t=>{
  const results=await app.evaluate(({BrowserWindow,session})=>{
    const wc=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('stageforge://app/')).webContents;
    const hooks=session.defaultSession.listeners('will-download');
    return ['test.stageforge.show.json','test-1920x1080.png','test-realtime-1280x720.mp4',
      'test-realtime-1280x720.webm','test.stageforge-controller.json'].map(filename=>{
      let action='no handler';
      const item={getFilename:()=>filename,cancel(){action='cancel'},setSaveDialogOptions(){action='save'},once(){}};
      for(const fn of hooks)fn({},item,wc);
      return [filename,action];
    });
  });
  t.diagnostic(JSON.stringify(results));
  assert.equal(results[0][1],'save','control download must reach editor route');
  assert.deepEqual(results.filter(([,action])=>action!=='save'),[]);
});

test('D3 • an uncheckpointed desk must not disappear on Walk in VR without consent', async t=>{
  const dialogs=[];
  page.on('dialog',async d=>{dialogs.push(d.message());await d.dismiss();});
  await page.evaluate(()=>new Promise((ok,fail)=>{
    navigator.locks.request('stageforge-session-recovery-v1',()=>new Promise(release=>{
      window.releaseQaLock=release;
      ok();
    })).catch(fail);
  }));
  await page.getByRole('button',{name:/Beat sync/i}).first().evaluate(el=>el.click());
  await page.locator('main[data-file-dirty="true"]').waitFor();
  await page.getByRole('button',{name:'Show files',exact:true}).evaluate(el=>el.click());
  const before=page.url();
  await page.getByTestId('show-files-walk-vr').evaluate(el=>el.click());
  await page.waitForURL(/xr-show\.html/,{timeout:20000}).catch(()=>{});
  const navigated=page.url()!==before;
  t.diagnostic(JSON.stringify({dialogs,navigated,enteredXR:page.url().includes('xr-show.html')}));
  await page.evaluate(()=>window.releaseQaLock?.()).catch(()=>{});
  assert.equal(navigated,false);
});
