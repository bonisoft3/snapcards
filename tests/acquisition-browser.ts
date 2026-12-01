import {chromium} from 'npm:playwright@1.65.1'
import assert from 'node:assert/strict'
import {prontoReady,prontoState} from './acceptance-readiness.ts'
const base=Deno.args[0]
if(!base||!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('pass an isolated local Snapcards release origin')
const output=Deno.args[1]??await Deno.makeTempDir({prefix:'receipt-browser-'})
await Deno.mkdir(output,{recursive:true})
const browser=await chromium.launch({headless:true,args:['--ignore-certificate-errors']})
const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:900}})
context.setDefaultTimeout(15000)
const page=await context.newPage()
const errors:string[]=[]
const requests:{path:string,buffered:boolean}[]=[]
page.on('pageerror',error=>errors.push(error.message))
context.on('request',request=>{const url=new URL(request.url());if(url.origin===base)requests.push({path:url.pathname,buffered:request.headers()['pronto-render']==='buffered'})})
const results:any={}
async function record(phase:string) {
 results[phase]={cards:await page.locator('.card-set-item').count(),state:await page.evaluate(prontoState),serviceWorker:await page.evaluate(()=>Boolean(navigator.serviceWorker.controller)),requests:requests.splice(0)}
 console.log(phase,JSON.stringify({cards:results[phase].cards,busy:results[phase].state.busy,serviceWorker:results[phase].serviceWorker}))
}
try {
 await page.goto(base+'/',{waitUntil:'domcontentloaded'})
 await page.waitForFunction(prontoReady,null,{timeout:60000})
 const count=await page.locator('.card-set-item').count();assert(count>0)
 const modules=await page.evaluate(()=>{const imports=JSON.parse(document.getElementById('pronto-assets')!.textContent!).imports;return Object.fromEntries(Object.entries(imports).filter(([key])=>key.endsWith('/vendor/mecha-client.js')))})
 assert.equal(Object.keys(modules).length,1)
 for(const path of Object.values(modules))assert(requests.some(request=>request.path===path),`module not requested: ${path}`)
 results.modules=modules
 await page.evaluate(()=>navigator.serviceWorker.ready)
 await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
 await page.waitForFunction(async()=>Boolean(await (await caches.open('pronto-entries-v2')).match(location.origin+'/')) ,null,{timeout:60000})
 await record('cold');await page.screenshot({path:output+'/cold.png'})
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(prontoReady,null,{timeout:60000});assert.equal(await page.locator('.card-set-item').count(),count);await record('warm')
 await context.setOffline(true)
 await page.reload({waitUntil:'domcontentloaded'})
 await page.locator('.card-set-item').first().waitFor({timeout:15000});assert.equal(await page.locator('.card-set-item').count(),count)
 assert(await page.locator('meta[name="pronto-kept"]').count());await record('offline');await page.screenshot({path:output+'/offline.png'})
 await context.setOffline(false)
 await page.waitForFunction(prontoReady,null,{timeout:60000});assert.equal(await page.locator('.card-set-item').count(),count);await record('reconnected')
 await page.locator('#btn-hero-play').click();await page.locator('#btn-next').waitFor({timeout:30000})
 const first=page.url();await page.locator('#btn-next').click();await page.waitForURL(url=>url.href!==first);results.nextCard=true
 await page.screenshot({path:output+'/card.png'})
 await page.goto(base+'/',{waitUntil:'domcontentloaded'});await page.waitForFunction(prontoReady,null,{timeout:60000})
 const card=page.locator('.card-set-item').first();const cardId=await card.getAttribute('data-id');assert(cardId)
 await card.locator('.fav-arm.when-unset .btn-fav').click();await card.locator('.fav-arm.when-set .btn-fav').waitFor()
 const guestBefore=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('pronto-token')!).user.id)
 await page.locator('.shell-signout').first().click()
 await page.waitForFunction(()=>{const session=JSON.parse(sessionStorage.getItem('pronto-token')??'null');return session&&!session.committed},null,{timeout:15000})
 assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('pronto-token')!).user.id),guestBefore)
 await page.waitForFunction(prontoReady,null,{timeout:60000})
 await page.locator(`.card-set-item[data-id="${cardId}"] .fav-arm.when-set .btn-fav`).waitFor()
 results.guestSignoutIdentity={sameDeviceIdentity:true,favoriteRetained:true}
 await record('guestSignout');await page.screenshot({path:output+'/guest-signout.png'})
 const other=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:900}})
 other.setDefaultTimeout(15000)
 try {
  const second=await other.newPage();second.on('pageerror',error=>errors.push(error.message))
  await second.goto(base+'/',{waitUntil:'domcontentloaded'});await second.waitForFunction(prontoReady,null,{timeout:60000})
  await second.waitForFunction(()=>Boolean(sessionStorage.getItem('pronto-token')))
  const otherId=await second.evaluate(()=>JSON.parse(sessionStorage.getItem('pronto-token')!).user.id)
  assert.notEqual(otherId,guestBefore)
  await second.locator(`.card-set-item[data-id="${cardId}"] .fav-arm.when-unset .btn-fav`).waitFor()
  results.otherDevice={differentGuest:true,priorFavoriteAbsent:true}
 } finally {await other.close()}
 assert.deepEqual(errors,[])
 results.errors=errors;results.status='passed'
} catch(error) {
 results.status='failed';results.failure=String(error);results.errors=errors;results.state=await page.evaluate(prontoState);await page.screenshot({path:output+'/failed.png'});throw error
} finally {await Deno.writeTextFile(output+'/browser.json',JSON.stringify(results,null,2));await browser.close()}
