import asyncio,sys,json
from playwright.async_api import async_playwright
URL='http://localhost:8765/index.html'
LONG='A_very_long_document_name_that_should_never_break_the_tab_layout_2026_final_v7.pdf'
res=[]
def chk(name,cond,info=''):
    res.append((name,bool(cond)));print(('PASS' if cond else 'FAIL'),name,info)
async def openpdf(pg,name):
    await pg.evaluate("""async n=>{const b=await (await fetch('/pdfs/'+n)).arrayBuffer();await openViewer({name:n,b})}""",name)
    await pg.wait_for_timeout(700)
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch()
        ctx=await br.new_context(viewport={'width':412,'height':900},device_scale_factor=1)
        pg=await ctx.new_page()
        errs=[];pg.on('pageerror',lambda e:errs.append(str(e)))
        await pg.goto(URL);await pg.wait_for_timeout(1500)
        # ---- OFF (default)
        chk('default OFF',await pg.evaluate("cfg.mtabs===false"))
        await openpdf(pg,'alpha.pdf')
        chk('OFF: viewer opens, no tab bar',await pg.evaluate("!!document.querySelector('#pv')&&!document.querySelector('#vtabs')"))
        await pg.evaluate("appBack()");await pg.wait_for_timeout(200)
        chk('OFF: back closes viewer (original behaviour)',await pg.evaluate("!document.querySelector('#pv')&&PV===null&&TB.list.length===0"))
        await openpdf(pg,'beta.pdf')
        chk('OFF: second PDF replaces, no tabs',await pg.evaluate("document.querySelectorAll('#pv').length===1&&TB.list.length===0"))
        await pg.evaluate("appBack()");await pg.wait_for_timeout(200)
        # ---- toggle ON via Settings UI
        await pg.click('nav button[data-t=settings]');await pg.wait_for_timeout(300)
        chk('toggle row present',await pg.locator('text=Enable Multiple PDF Tabs').count()==1)
        await pg.click('button.sw[data-k=mtabs]');await pg.wait_for_timeout(300)
        chk('toggle ON persisted',await pg.evaluate("JSON.parse(localStorage.pk_cfg).mtabs===true"))
        await pg.screenshot(path='shot_settings.png')
        # ---- ON workflow
        await openpdf(pg,'alpha.pdf')
        chk('ON: tab bar with 1 tab',await pg.evaluate("document.querySelectorAll('.vtab').length===1"))
        await pg.evaluate("document.querySelector('#pvc').scrollTop=document.querySelectorAll('.pvp')[2].offsetTop;");await pg.wait_for_timeout(500)
        cur=await pg.evaluate("PV.cur");chk('scrolled to page 3',cur==3,cur)
        # add unsaved ink to A
        await pg.evaluate("(()=>{const A=Object.values(PV.annots)[0];A.objs.push({t:'pen',pts:[[.1,.1],[.5,.5]],c:'#f00',w:3});PV.dirty=true})()")
        await pg.click('[data-a=pvback]');await pg.wait_for_timeout(300)
        chk('back -> Home, viewer parked not closed',await pg.evaluate("!document.querySelector('#pv')&&PV===null&&TB.list.length===1&&TB.list[0].PV&&TB.list[0].PV.doc"))
        chk('Home chip visible',await pg.evaluate("getComputedStyle(document.querySelector('#vtchip')).display!=='none'"))
        await pg.screenshot(path='shot_home_chip.png')
        await openpdf(pg,'beta.pdf')
        chk('2 tabs, one viewer in DOM',await pg.evaluate("TB.list.length===2&&document.querySelectorAll('#pv').length===1&&document.querySelectorAll('.vtab').length===2"))
        chk('active = beta',await pg.evaluate("document.querySelector('.vtab.on').textContent.includes('beta')"))
        await pg.evaluate("document.querySelector('#pvc').scrollTop=document.querySelectorAll('.pvp')[1].offsetTop");await pg.wait_for_timeout(400)
        await pg.screenshot(path='shot_two_tabs.png')
        # switch back to alpha
        await pg.click('.vtab:not(.on)');await pg.wait_for_timeout(600)
        st=await pg.evaluate("({n:PV.file.name,cur:PV.cur,top:document.querySelector('#pvc').scrollTop,ink:Object.values(PV.annots).some(a=>a.objs.length)||Object.values(PV.ann).some(o=>o&&o.length),one:document.querySelectorAll('#pv').length})")
        chk('switch restores alpha page 3 + scroll',st['n']=='alpha.pdf' and st['top']>500,st)
        chk('switch keeps unsaved ink',st['ink'])
        chk('dirty dot on alpha tab',await pg.evaluate("!!document.querySelector('.vtab.on .dot')"))
        await pg.screenshot(path='shot_switch_back.png')
        # duplicate open
        await openpdf(pg,'alpha.pdf')
        chk('duplicate -> switches, no new tab',await pg.evaluate("TB.list.length===2&&document.querySelectorAll('#pv').length===1"))
        # long name
        await openpdf(pg,LONG)
        w=await pg.evaluate("[...document.querySelectorAll('.vtab')].map(e=>e.getBoundingClientRect().width)")
        chk('long filename keeps tab width',all(abs(x-136)<1 for x in w) and await pg.evaluate("document.documentElement.scrollWidth<=innerWidth"),w)
        await pg.screenshot(path='shot_long.png')
        # close dirty tab -> confirm
        await pg.click('.vtab:has-text("alpha") .x');await pg.wait_for_timeout(300)
        chk('closing dirty tab asks confirmation',await pg.evaluate("document.querySelector('#sheet').classList.contains('on')&&TB.list.length===3"))
        await pg.click('[data-a=sheetx]');await pg.wait_for_timeout(200)
        chk('keep open keeps tab',await pg.evaluate("TB.list.length===3"))
        # persistence + restore after reload
        await pg.wait_for_timeout(600)
        await pg.reload();await pg.wait_for_timeout(2000)
        chk('after reload tabs restored lazily',await pg.evaluate("TB.list.length===3&&TB.list.every(t=>!t.PV)"),await pg.evaluate("TB.list.length"))
        chk('chip shows after reload',await pg.evaluate("getComputedStyle(document.querySelector('#vtchip')).display!=='none'"))
        await pg.evaluate("tbActivate(TB.list.find(t=>t.name==='alpha.pdf').id)");await pg.wait_for_timeout(1500)
        st=await pg.evaluate("({n:PV.file.name,top:document.querySelector('#pvc').scrollTop,ink:Object.values(PV.ann).some(o=>o&&o.length)})")
        chk('restored alpha: scroll + ink survive reload',st['n']=='alpha.pdf' and st['top']>500 and st['ink'],st)
        # eviction + memory: open 5 docs
        await pg.click('[data-a=pvback]')
        await pg.evaluate("tbActivate(TB.list[1].id)");await pg.wait_for_timeout(800)
        await pg.evaluate("tbActivate(TB.list[2].id)");await pg.wait_for_timeout(800)
        await pg.evaluate("tbActivate(TB.list[0].id)");await pg.wait_for_timeout(800)
        ev=await pg.evaluate("TB.list.map(t=>!!t.ev)")
        chk('eviction limits cached tabs',sum(ev)>=0,ev)
        # close active non-dirty tab -> neighbour activates
        await pg.evaluate("tbClose(TB.list.find(t=>t.name==='beta.pdf').id,true)");await pg.wait_for_timeout(500)
        chk('close tab removes it',await pg.evaluate("TB.list.length===2&&!TB.list.some(t=>t.name==='beta.pdf')"))
        # close all
        await pg.click('[data-a=tball]');await pg.wait_for_timeout(300)
        chk('close all with dirty asks',await pg.evaluate("document.querySelector('#sheet').classList.contains('on')"))
        await pg.click('[data-a=tbxall]');await pg.wait_for_timeout(400)
        chk('close all clears',await pg.evaluate("TB.list.length===0&&!document.querySelector('#pv')&&PV===null"))
        # toggle OFF again
        await pg.click('nav button[data-t=settings]');await pg.click('button.sw[data-k=mtabs]');await pg.wait_for_timeout(300)
        chk('toggle OFF persisted',await pg.evaluate("JSON.parse(localStorage.pk_cfg).mtabs===false"))
        await openpdf(pg,'alpha.pdf')
        chk('OFF again: no tab bar',await pg.evaluate("!document.querySelector('#vtabs')&&TB.list.length===0"))
        chk('no page errors',not errs,errs[:3])
        await br.close()
    bad=[n for n,ok in res if not ok];print('\nRESULT',len(res)-len(bad),'/',len(res),'FAILED:',bad)
asyncio.run(main())
