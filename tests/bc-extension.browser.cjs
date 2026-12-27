'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://businesscentral.dynamics.com';
const frameUrl = origin + '/test-tenant/Production?page=9300';
const shellUrl = origin + '/test-tenant/Production?company=Demo%20Company&page=41&bookmark=test';
const viewUrl = shellUrl + '&mode=View';
const savedFrameUrl = frameUrl + '&mode=View';
const extensionScript = path.join(__dirname, '..', 'browser-extension', 'fill.js');

// The lookup and Lines headers are separate tables from their data rows, matching
// the live control. Validating Quantity makes the previous row read-only.
function fixture(mode) {
  const headers = ['Error', 'Type', '', 'No.', 'Description', 'Variant Code', 'Quantity', 'Unit of Measure Code',...(/^crv/.test(mode)?['Project Code']:[])];
  return `<!doctype html><main id="quote_form"><h1>Sales Quote</h1><h2>Q00000109</h2>
    <label for="customer">Customer No.</label><input id="customer" value="100139">
    <div class="ms-nav-band-container"><label id="shipToHeaderlbl" for="shipToHeaderee">Ship-to</label>
      <select id="shipToHeaderee" aria-labelledby="shipToHeaderlbl"><option>Default (Sell-to Address)</option><option selected>Alternate Shipping Address</option><option>Custom Address</option></select>
      <label id="shipToCodelbl" for="shipToCodeee">Code</label><input id="shipToCodeee" value="S01"></div>
    <div class="ms-nav-band-container"><label id="fakeBillCodelbl">Code</label><input id="fakeBillCodeee" value="S02"></div>
    <div role="grid" id="lines"><table><thead><tr>${headers.map(x => '<th>' + x + '</th>').join('')}</tr></thead></table>
    <table><tbody id="rows"></tbody></table></div></main>
    <script>
    const mode = ${JSON.stringify(mode)};
    const rows = document.querySelector('#rows');
    const existing = mode === 'existing' ? '101001A' : '106102A';
    let interactions = [];
    let model = [{ type: 'Item', item: existing, description: 'Existing product', qty: '1', unit: 'CS' }, {}, {}, {}];
    let active = mode === 'type' ? -1 : 1;
    let lookup;
    function render() {
      rows.replaceChildren();
      model.forEach((data, i) => {
        const row = rows.insertRow(); row.setAttribute('role', 'row');
        ['', 'type', '', 'item', 'description', '', 'qty', 'unit',...(/^crv/.test(mode)?['project']:[])].forEach((field, index) => {
          const cell = row.insertCell();
          if (!field) { if (index === 0) cell.style.width = '10px'; return; }
          const fallback = field === 'type' && i === active && mode !== 'type' ? 'Item' : '';
          if (i !== active) {
            cell.textContent = data[field] || '';
            cell.style.minWidth = '16px';
            cell.onclick = () => {
              if (data.item) throw new Error('existing row targeted');
              active = i;
              renderInto(row, data, i);
              for (const other of rows.rows) if (other !== row) {
                const oldIndex = other.rowIndex;
                renderInto(other, model[oldIndex], oldIndex);
              }
              row.cells[index].querySelector('input')?.focus();
            };
          } else createEditor(cell, field, data, fallback);
        });
      });
    }
    function renderInto(row, data, i) {
      ['', 'type', '', 'item', 'description', '', 'qty', 'unit',...(/^crv/.test(mode)?['project']:[])].forEach((field, index) => {
        if (!field) return;
        const cell = row.cells[index];
        cell.replaceChildren();
        if (i === active) createEditor(cell, field, data, field === 'type' && mode !== 'type' ? 'Item' : '');
        else cell.textContent = mode === 'stale display' && i === 1 && field === 'qty' ? '' : data[field] || '';
      });
    }
    function createEditor(cell, field, data, fallback) {
      const el = document.createElement('input');
      el.value = data[field] || fallback;
      el.dataset.field = field;
      if (field === 'item' || field === 'unit'||field==='project') {
        el.addEventListener('input', () => {
          interactions.push(field + ':' + el.value);
          if (mode !== 'timeout') setTimeout(() => showPicker(el, field, data), 25);
        });
      }
      if (field === 'type') el.onchange = () => { data.type = el.value; };
      let nativeInput = false;
      if (field === 'qty') el.oninput = event => {
        if (event.isTrusted) {
          nativeInput = true;
          interactions.push('native:' + el.value);
        }
      };
      if (field === 'qty') el.onchange = () => {
        interactions.push('qty:' + el.value);
        if (mode === 'quantity') {
          el.setAttribute('aria-invalid', 'true');
          const alert = document.createElement('p');
          alert.setAttribute('role', 'alert');
          alert.textContent = 'Quantity exceeds limit';
          document.body.append(alert);
        } else if (mode !== 'tab required' && nativeInput) data.qty = el.value;
      };
      if (field === 'qty') el.onkeydown = event => {
        if (mode === 'tab required' && event.key === 'Tab' && event.keyCode === 9 && document.activeElement === el) {
          interactions.push('tab:' + el.value);
          data.qty = el.value;
        }
      };
      cell.append(el);
    }
    function showPicker(input, field, data) {
      lookup?.remove();
      lookup = document.createElement('div'); lookup.setAttribute('role', 'grid');
      lookup.id = 'lookup'; input.setAttribute('aria-controls', 'lookup');
      const isItem = field === 'item';
      const isAccount=isItem&&data.type==='G/L Account';
      const names = isAccount?['No.','Name']:isItem ? ['No.', '', 'Description', 'Base Unit of Measure', 'D', 'E', 'F'] : ['Code', 'Description'];
      lookup.innerHTML = '<table><thead><tr>' + names.map(name => '<th>'+name+'</th>').join('') +
        '</tr></thead></table><table><tbody></tbody></table>';
      const items = mode === 'missing' ? [input.value + 'ZZ'] : mode === 'duplicate' ? [input.value, input.value] : [input.value];
      for (const code of items) {
        const row = lookup.querySelector('tbody').insertRow(); row.setAttribute('role','row');
        const button = document.createElement('button'); button.textContent = code;
        row.insertCell().append(button);
        for(let i=1;i<names.length;i++) row.insertCell().textContent = i === 2 ? 'New product' : '';
        button.onclick = () => {
          interactions.push('selected:' + code);
          if (mode === 'ignored') return;
          lookup.remove(); lookup = null;
          const address = input.closest('tr');
          setTimeout(() => {
            if (isItem) {
              data.item = code; data.description = isAccount?'CRV Pay':'New product'; data.unit = isAccount?'':'CS'; data.type = isAccount?'G/L Account':'Item';
              if(mode==='crv wrong project'){data.project='OTHER';address.querySelector('[data-field=project]').value='OTHER';}
              address.querySelector('[data-field=description]').value = data.description;
              address.querySelector('[data-field=unit]').value = data.unit;
            } else if(field==='project'){data.project=code;} else { data.unit = code; }
            input.value = code;
          }, 30);
        };
      }
      document.body.append(lookup);
    }
    render();
    window.readFixture = () => ({ model, interactions });
    </script>`;
}

function savedFixture(line) {
  const fields = ['', 'Item', '', line.item, line.description, '', line.qty, line.unit];
  return fixture('success').split('<script>')[0]
    .replace('<label for="customer">Customer No.</label><input id="customer" value="100139">',
      '<span id="customerlbl">Customer No.</span><span id="customeree">100139</span>')
    .replace('<tbody id="rows"></tbody>',
      '<tbody><tr>' + fields.map(value => '<td>' + (value || '') + '</td>').join('') + '</tr></tbody>');
}

async function packagedExtension(mode, savedQuantity) {
  const extension = path.dirname(extensionScript);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const popupUrl = 'chrome-extension://' + new URL(worker.url()).host + '/popup.html';
    const catalogUrl = 'https://raw.githack.com/roxy-catalog/roxy-catalog/fixture/index.html';
    const browserPreviewJs = path.join(__dirname, '..', 'bc-order-preview.js');
    let quoteFrame;
    if (mode === 'stale display') {
      // Chrome can start an extension-created tab's first network request
      // before Playwright attaches. Reserve a blank, already routed target and
      // let the actual extension navigate and inspect it in the background.
      const reader = await context.newPage();
      await reader.goto('about:blank#saved-quote-fixture');
      await worker.evaluate(async () => {
        const [readerTab] = (await chrome.tabs.query({})).filter(tab => tab.url === 'about:blank#saved-quote-fixture');
        chrome.tabs.create = options => {
          if (options.active !== false || options.windowId !== readerTab.windowId) throw Error('Expected an inactive reader tab');
          return chrome.tabs.update(readerTab.id, { url: options.url });
        };
      });
    }
    let reads = 0;
    await context.route('https://**/*', async route => {
      const url = route.request().url();
      if (url === catalogUrl) return route.fulfill({ path: path.join(__dirname, '..', 'index.html'), contentType: 'text/html' });
      if (url === catalogUrl.replace('index.html', 'bc-order-preview.js')) {
        return route.fulfill({ path: browserPreviewJs, contentType: 'application/javascript' });
      }
      if (url === shellUrl) return route.fulfill({ contentType: 'text/html',
        body: '<title>Sales Quote - Q00000109 (LIVE)</title><iframe src="' + frameUrl + '" style="width:1100px;height:580px"></iframe>' });
      if (url === frameUrl) return route.fulfill({ contentType: 'text/html', body: fixture(mode) });
      if (url === viewUrl) {
        reads += 1;
        return route.fulfill({ contentType: 'text/html',
          body: '<iframe src="' + savedFrameUrl + '" style="width:1100px;height:580px"></iframe>' });
      }
      if (url === savedFrameUrl) {
        const line = await quoteFrame.evaluate(() => window.readFixture().model[1]);
        assert.equal(line.qty, '2');
        return route.fulfill({ contentType: 'text/html',
          body: savedFixture({ ...line, qty: savedQuantity ? line.qty : '' }) });
      }
      return route.abort();
    });
    await context.addInitScript(({ catalogUrl }) => {
      if (location.href !== catalogUrl) return;
      localStorage.setItem('roxy_customers', JSON.stringify({
        currentId: 'fixture', customers: [{ id: 'fixture', no: '100139', name: 'Mock quote customer', shipTo: 'S01' }]
      }));
      localStorage.setItem('roxy_quantities', JSON.stringify({ '101103A': 2 }));
      localStorage.setItem('roxy_units', JSON.stringify({ '101103A': 'PK' }));
    }, { catalogUrl });
    const catalog = context.pages()[0];
    await catalog.goto(catalogUrl);
    const popup = await context.newPage();
    await popup.goto(popupUrl);
    await catalog.bringToFront();
    await popup.locator('#capture').evaluate(button => button.click());
    await popup.getByText('101103A × 2 PK').waitFor({ timeout: 5000 }).catch(async error => {
      console.error('capture status:', await popup.locator('#status').innerText());
      throw error;
    });
    assert.equal(await popup.locator('#start').isDisabled(), true);
    const quote = await context.newPage();
    await quote.goto(shellUrl);
    await quote.bringToFront();
    quoteFrame = quote.frames().find(item => item.url() === frameUrl);
    await popup.locator('#inspect').evaluate(button => button.click());
    await popup.getByText('已识别报价单框架和空白行。此次检查只读。', { exact: false }).waitFor({ timeout: 5000 });
    const status = await popup.locator('#status').innerText();
    const report = JSON.parse(status.slice(status.indexOf('{')));
    assert.equal(report.inspectedFrameCount, 2);
    assert.equal(report.quoteFrameCount, 1);
    assert.equal(report.linesFrameCount, 1);
    assert.equal(report.frames.find(frame => frame.frameId === 0).quote, false);
    assert.equal(report.frames.find(frame => frame.frameId !== 0).quote, true);
    assert.equal(report.frames.find(frame => frame.frameId !== 0).shipToMatch, true);
    assert.doesNotMatch(status, /S01|S02/);
    assert.doesNotMatch(status, /100139|101103A|https:\/\/|Q00000109/);
    assert.deepEqual(await quoteFrame.evaluate(() => window.readFixture().interactions), []);
    await popup.locator('#confirm').evaluate(box => box.click());
    await popup.locator('#start').evaluate(button => button.click());
    const resultText = savedQuantity ? '填写完成 · 1/1 行已核对' : 'saved_line_mismatch';
    await popup.getByText(resultText, { exact: false }).waitFor({ timeout: 25000 }).catch(async error => {
      console.error('popup status:', await popup.locator('#status').innerText(), await popup.locator('#runOutput').innerText());
      throw error;
    });
    const { model, interactions } = await quoteFrame.evaluate(() => window.readFixture());
    assert.equal(model[1].qty, '2');
    assert.equal(model[1].unit, 'PK');
    assert.ok(interactions.includes('native:2'), 'quantity must fire native input');
    assert.equal(reads, mode === 'stale display' ? 1 : 0);
    assert.ok(!context.pages().some(page => page.url() === viewUrl));
    console.log('PASS packaged MV3: ' + (mode === 'success'
      ? 'Catalog bridge, popup, background, pinned BC iframe'
      : savedQuantity ? 'independent saved quantity readback' : 'saved blank quantity stops the run'));
  } finally { await context.close(); }
}


async function packagedReview(){
  const extension=path.dirname(extensionScript);
  const context=await chromium.launchPersistentContext('',{channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension]});
  try{
    const source='https://raw.githack.com/roxy-catalog/roxy-catalog/fixture/index.html';
    const list=origin+'/test-tenant/Production?company=Demo%20Company&page=9305';
    const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
    const base='chrome-extension://'+new URL(worker.url()).host+'/popup.html?review=';
    await context.route('https://**/*',route=>{
      const u=route.request().url();
      if(u===source)return route.fulfill({contentType:'text/html',body:`<select id="customerSelect"><option>100139 · T&T SUPERMARKET</option></select><div><button id="bcPreviewBtn">Old Quote Preview</button></div><script>document.addEventListener('roxy-bc-extension-request',()=>document.dispatchEvent(new CustomEvent('roxy-bc-extension-response',{detail:{ok:true,customerNumber:'100139',shipToCode:'19630',lines:[{sku:'101001A',quantity:2,unit:'CS'},{sku:'105059A',quantity:1,unit:'CS'}]}})))</script>`});
      if(u===list)return route.fulfill({contentType:'text/html',body:'<form aria-label="Sales Orders"><button type="button" role="menuitem" id="new" onclick="document.body.dataset.clicked=1">新建</button></form>'});
      return route.abort();
    });
    const catalog=context.pages()[0];await catalog.goto(source);
    const bc=await context.newPage();await bc.goto(list);
    await catalog.bringToFront();
    await catalog.locator('#roxyBcOneClick').waitFor();
    await catalog.locator('#roxyBcOneClick').evaluate(b=>b.click());
    assert.equal(context.pages().filter(p=>p.url().startsWith(base)).length,0,'untrusted synthetic clicks must not open review');
    const opened=context.waitForEvent('page');
    await catalog.locator('#roxyBcOneClick').click();
    const review=await opened;
    await review.waitForURL(u=>u.href.startsWith(base));
    await review.getByText('101001A × 2 CS').waitFor();
    await review.getByText('105059A × 1 CS').waitFor();
    assert.equal(await review.locator('#kind').inputValue(),'create');
    assert.equal(await review.locator('#first').count(),0,'removed first-row toggle must not return');
    assert.equal(await review.locator('#preview li').count(),2,'full cart must be visible');
    assert.equal(await review.locator('#reconcile').isVisible(),false,'read-only developer diagnostics stay out of one-click review');
    assert.equal(await review.locator('#start').isDisabled(),true);
    assert.match(await review.locator('#reviewTarget').innerText(),/Demo Company/);
    assert.equal(await review.locator('#shipToSelection').inputValue(),'19630');
    assert.equal(await bc.locator('body').getAttribute('data-clicked'),null,'no New without confirmation');
    console.log('PASS packaged Catalog launcher and trusted full cart review');
  }finally{await context.close();}
}

(async () => {
  const browser = await chromium.launch();
  try {
    const scenarios = [
      ['success', true, undefined, 2],
      ['type', true, undefined, 1],
      ['wrong ship-to', false, 'ship_to_mismatch', 0],
      ['tab required', true, undefined, 1],
      ['missing', false, 'lookup_no_match', 0],
      ['duplicate', false, 'lookup_duplicate', 0],
      ['existing', false, 'existing_item', 0],
      ['timeout', false, 'lookup_timeout', 0],
      ['ignored', false, 'selection_unverified', 0],
      ['quantity', false, 'bc_validation', 0],
      ['interrupt', false, 'stopped', 0],
      ['dom changed', false, 'frame_changed', 0]
    ];
    for (const [mode, ok, code, completed] of scenarios) {
      const page = await browser.newPage();
      try {
        await page.route('**/*', route => {
          const url = route.request().url();
          if (url === shellUrl) return route.fulfill({ contentType: 'text/html', body: '<iframe src="' + frameUrl + '" style="width:1100px;height:580px"></iframe>' });
          if (url === frameUrl) return route.fulfill({ contentType: 'text/html', body: fixture(mode) });
          return route.abort();
        });
        await page.goto(shellUrl);
        const frame = page.frames().find(candidate => candidate.url() === frameUrl);
        await frame.evaluate(() => { window.chrome = { runtime: { onMessage: { addListener() {} } } }; });
        await frame.addScriptTag({ path: extensionScript });
        const lines = [{ sku: '101001A', quantity: 2, unit: 'PK' }];
        if (mode === 'success') lines.push({ sku: '105059A', quantity: 4, unit: 'CS' });
        const result = await frame.evaluate(async ({ lines, mode }) => {
          const seen = [];
          const found = window.roxyQuoteFill.inspect();
          const run = await window.roxyQuoteFill.fill(lines, '100139', async () => true, progress => {
            seen.push(progress);
            if (mode === 'dom changed' && progress.stage === 'unit') {
              const grid = document.querySelector('#lines');
              grid.replaceWith(grid.cloneNode(true));
            }
          }, () => mode === 'interrupt' && window.readFixture().interactions.includes('item:101001A'),
          { waitMs: 500, stableMs: 45, pollMs: 10 }, undefined, mode === 'wrong ship-to' ? 'S02' : 'S01');
          const after = window.readFixture();
          const repeat = mode === 'success' ? await window.roxyQuoteFill.fill(lines, '100139',
            async () => { throw new Error('repeat must not mutate'); }, () => {}, () => false) : null;
          return { found, run, seen, after, repeat };
        }, { lines, mode });
        assert.equal(result.found.ready, true, mode);
        assert.deepEqual(result.found.shipping, { mode: 'alternate', code: 'S01' }, mode);
        if (mode === 'wrong ship-to') assert.deepEqual(result.after.interactions, []);
        assert.equal(result.run.ok, ok, JSON.stringify({ mode, result }));
        assert.equal(result.run.code, code, mode);
        assert.equal(result.run.completed, completed, mode);
        assert.equal(result.after.model[0].qty, '1', mode);
        assert.equal(result.after.model[0].description, 'Existing product', mode);
        if (mode === 'success') {
          assert.deepEqual(result.after.model[1], { type: 'Item', item: '101001A', description: 'New product', qty: '2', unit: 'PK' });
          assert.deepEqual(result.after.model[2], { type: 'Item', item: '105059A', description: 'New product', qty: '4', unit: 'CS' });
          assert.ok(result.after.interactions.indexOf('qty:2') < result.after.interactions.indexOf('item:105059A'));
          assert.equal(result.repeat.code, 'existing_item');
        }
        if (['missing', 'duplicate', 'existing', 'timeout', 'interrupt'].includes(mode)) {
          assert.ok(!result.after.interactions.some(entry => entry.startsWith('selected:')), mode);
        }
        if (mode === 'ignored') assert.ok(!result.after.interactions.some(entry => entry.startsWith('qty:')));
        if (mode === 'tab required') {
          assert.equal(result.after.model[1].qty, '2');
          assert.ok(result.after.interactions.includes('tab:2'));
        }
        console.log('PASS ' + mode);
      } finally { await page.close(); }
    }
    // Real Sales Order heading format, status and existing-row guards.
    for (const mode of ['empty Open','released','existing lines','wrong number']) {
      const page=await browser.newPage();
      try {
        let html=fixture('success').replace('<h1>Sales Quote</h1><h2>Q00000109</h2>',
          '<h1>Sales Order</h1><h2>S12345678 ∙ Test Customer</h2><span id="statuslbl">Status</span><span id="statusee">'+(mode==='released'?'Released':'Open')+'</span>');
        if(mode!=='existing lines') html=html.replace("let model = [{ type: 'Item', item: existing, description: 'Existing product', qty: '1', unit: 'CS' }, {}, {}, {}];","let model = [{}, {}, {}, {}];");
        await page.route('**/*', route => {
          const u=route.request().url();
          if(u===shellUrl) return route.fulfill({contentType:'text/html',body:'<iframe src="'+frameUrl+'" style="width:1100px;height:580px"></iframe>'});
          if(u===frameUrl) return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
          return route.abort();
        });
        await page.goto(shellUrl);
        const frame=page.frames().find(f=>f.url()===frameUrl);
        await frame.evaluate(()=>{window.chrome={runtime:{onMessage:{addListener(){}}}}});
        await frame.addScriptTag({path:extensionScript});
        const result=await frame.evaluate(async mode=>{
          const found=window.roxyQuoteFill.inspect();
          const run=await window.roxyQuoteFill.fill([{sku:'101001A',quantity:2,unit:'PK'}],'100139',async()=>true,()=>{},()=>false,
            {waitMs:650,stableMs:45,pollMs:10},undefined,'S01',{kind:'order',number:mode==='wrong number'?'S99999999':'S12345678'});
          return {found,run,after:window.readFixture()};
        },mode);
        assert.equal(result.found.documentKind,'order');
        assert.equal(result.found.documentNumber,'S12345678');
        assert.equal(result.found.emptyOrder,mode!=='existing lines');
        assert.equal(result.run.ok,mode==='empty Open',JSON.stringify({mode,result}));
        if(mode==='empty Open') {
          assert.equal(result.after.model.filter(r=>r.item==='101001A'&&r.qty==='2'&&r.unit==='PK').length,1);
        } else {
          assert.equal(result.after.interactions.length,0);
        }
        console.log('PASS order '+mode);
      } finally {await page.close();}
    }

    // The configured-account path adds both the goods' project and a G/L Account row.
    for(const mode of ['crv','crv wrong project']){
      const page=await browser.newPage();
      try{
        let html=fixture(mode).replace('<h1>Sales Quote</h1><h2>Q00000109</h2>','<h1>Sales Order</h1><h2>S12345678 ∙ Test Customer</h2><span id="statuslbl">Status</span><span id="statusee">Open</span>')
          .replace("let model = [{ type: 'Item', item: existing, description: 'Existing product', qty: '1', unit: 'CS' }, {}, {}, {}];","let model = [{}, {}, {}, {}];");
        await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
        await page.goto(shellUrl);
        await page.evaluate(()=>{window.chrome={runtime:{onMessage:{addListener(){}}}}});
        await page.addScriptTag({path:extensionScript});
        const result=await page.evaluate(async()=>{
          const lines=[{sku:'101001A',quantity:2,unit:'CS',project:'CRV-GL'},{sku:'GL:2018',number:'2018',type:'G/L Account',quantity:2,unit:'CS',project:'CRV-GL'}];
          const inspect=window.roxyQuoteFill.inspect();
          const run=await window.roxyQuoteFill.fill(lines,'100139',async()=>true,()=>{},()=>false,{waitMs:1000,stableMs:45,pollMs:10},undefined,'S01',{kind:'order',number:'S12345678'});
          return {inspect,run,after:window.readFixture()};
        });
        assert.equal(result.inspect.projectReadable,true,JSON.stringify(result));
        assert.equal(result.run.ok,mode==='crv',JSON.stringify(result));
        if(mode==='crv'){
          assert.equal(result.run.completed,2);
          assert.deepEqual(result.after.model.find(x=>x.item==='101001A'),{type:'Item',item:'101001A',description:'New product',unit:'CS',project:'CRV-GL',qty:'2'});
          assert.deepEqual(result.after.model.find(x=>x.item==='2018'),{type:'G/L Account',item:'2018',description:'CRV Pay',unit:'CS',project:'CRV-GL',qty:'2'});
        }else{
          assert.equal(result.run.code,'project_existing');
          assert.equal(result.after.model.some(x=>x.item==='2018'),false);
        }
        console.log('PASS '+mode+' configured accounting row');
      }finally{await page.close();}
    }

    // Read-only inspection, one New click and unique customer lookup on a simulated card.
    {
      const page=await browser.newPage();
      try {
        await page.route('**/*', route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<form aria-label="Sales Orders"><button type="button" role="menuitem" id="new">新建</button></form>
          <script>
          window.actions=[];
          document.getElementById('new').onclick=()=>{
            actions.push('new');
            document.body.innerHTML='<form aria-label="新建 - Sales Order"><h1>Sales Order</h1><h2 id="number"></h2><label id="clbl">Customer No.</label><input id="cee" aria-owns="lookup"><label id="nlbl">Customer Name</label><input id="nee"><span id="slbl">Status</span><span id="see">Open</span><label id="extlbl">External Document No.</label><input id="extee" maxlength="35"><span id="tlbl">Total Item Lines Entered</span><span id="tee">0</span><div class="ms-nav-band-container"><label id="shlbl">Ship-to</label><select id="shee"><option>Default (Sell-to Address)</option><option>Alternate Shipping Address</option></select><div id="shipFields" hidden><label id="shcodelbl">Code</label><input id="shcodeee" aria-owns="shipLookup"><div id="shipLookup" hidden><table><thead><tr><th>Code</th><th>Name</th></tr></thead></table><table><tbody><tr><td><button type="button" id="shipExact">A01</button></td><td>Store A</td></tr><tr><td>A010</td><td>Other</td></tr></tbody></table></div></div></div><div id="lookup" hidden><table><thead><tr><th>No.</th><th>Name</th></tr></thead></table><table><tbody><tr><td><button type="button" id="exact">100139</button></td><td>Test Customer</td></tr><tr><td>1001390</td><td>Other</td></tr></tbody></table></div></form>';
            const c=document.getElementById('cee');
            document.getElementById('nee').onchange=()=>actions.push('name:'+document.getElementById('nee').value);
            document.getElementById('extee').onchange=()=>actions.push('external:'+document.getElementById('extee').value);
            document.getElementById('shee').onchange=()=>{document.getElementById('shipFields').hidden=false;actions.push('ship-mode');};
            document.getElementById('shcodeee').oninput=()=>{document.getElementById('shipLookup').hidden=false;actions.push('ship-lookup');};
            document.getElementById('shipExact').onclick=()=>{document.getElementById('shipLookup').hidden=true;actions.push('ship-selected');};
            c.oninput=()=>{document.getElementById('lookup').hidden=false;actions.push('lookup:'+c.value);};
            document.getElementById('exact').onclick=()=>{actions.push('selected');document.getElementById('number').textContent='S12345678 ∙ Test Customer';document.getElementById('nee').value='Test Customer';document.getElementById('lookup').hidden=true;};
          };
          </script>`}));
        await page.goto(shellUrl);
        await page.evaluate(()=>{window.chrome={runtime:{id:'test-extension',sendMessage:async()=>({ok:true}),onMessage:{addListener:f=>window.createListener=f}}}});
        await page.addScriptTag({path:require('node:path').join(__dirname,'../browser-extension/create.js')});
        const result=await page.evaluate(async()=>{
          const send=m=>new Promise(resolve=>window.createListener(m,{id:'test-extension'},resolve));
          const initial=window.roxyCreateDraft.inspect();
          const before=[...window.actions];
          const clicked=await send({type:'ROXY_CREATE_CLICK',runId:'test'});
          const blank=window.roxyCreateDraft.inspect();
          const repeat=await send({type:'ROXY_CREATE_CLICK',runId:'test'});
          const chosen=await send({type:'ROXY_CREATE_CUSTOMER',runId:'test',customer:'100139'});
          const wrong=await send({type:'ROXY_CREATE_SHIP_TO',runId:'test',customer:'100139',number:'S99999999',code:'A01'});
          const ship=await send({type:'ROXY_CREATE_SHIP_TO',runId:'test',customer:'100139',number:'S12345678',code:'A01'});
          document.getElementById('nee').value='TAWA SUPERMARKET, INC.';
          const named=await send({type:'ROXY_CREATE_RANCH_NAME',runId:'test',customer:'100139',number:'S12345678',value:'TAWA SUPERMARKET, INC.1012',original:'TAWA SUPERMARKET, INC.',store:'1012'});
          const ext=await send({type:'ROXY_CREATE_EXTERNAL_DOC',runId:'test',customer:'100139',number:'S12345678',value:'TESTPO #1012'});
          const overwrite=await send({type:'ROXY_CREATE_EXTERNAL_DOC',runId:'test',customer:'100139',number:'S12345678',value:'OTHER #1012'});
          const previousActions=[...window.actions];
          async function modalScenario(customerCode,duplicate=false){
            const card=document.querySelector('form');
            const select=document.getElementById('shee');
            const input=document.getElementById('shcodeee');
            select.selectedIndex=0;input.value='';document.getElementById('shipFields').hidden=true;
            select.onchange=()=>{
              document.getElementById('shipFields').hidden=false;
              card.setAttribute('aria-hidden','true');
              const dialog=document.createElement('form');
              dialog.setAttribute('role','dialog');dialog.setAttribute('aria-labelledby','addressTitle');
              dialog.innerHTML='<h1 id="addressTitle">选择 - Ship-to Address List - '+customerCode+' ∙ Test Customer</h1><div role="grid"><table><thead><tr><th></th><th><a title="Code">Code</a></th><th>Name</th></tr></thead></table><table><tbody><tr role="row" aria-selected="true"><td></td><td>19630 002</td><td>Dairy</td></tr><tr role="row" aria-selected="false"><td></td><td>19630</td><td>Grocery</td></tr>'+(duplicate?'<tr role="row" aria-selected="false"><td></td><td>19630</td><td>Duplicate</td></tr>':'')+'</tbody></table></div><button type="button">确定</button>';
              document.body.append(dialog);
              for(const row of dialog.querySelectorAll('tbody tr'))row.onclick=()=>{for(const r of dialog.querySelectorAll('tbody tr'))r.setAttribute('aria-selected',String(r===row));actions.push('modal-selected:'+row.cells[1].innerText);}
              dialog.querySelector('button').onclick=()=>{input.value=dialog.querySelector('[aria-selected="true"]').cells[1].innerText;actions.push('modal-confirm:'+input.value);dialog.remove();card.removeAttribute('aria-hidden');};
            };
            const result=await send({type:'ROXY_CREATE_SHIP_TO',runId:'test',customer:'100139',number:'S12345678',code:'19630'});
            const remaining=document.querySelector('[role="dialog"]');
            if(remaining){remaining.remove();card.removeAttribute('aria-hidden');}
            return {result,code:input.value};
          }
          const modal=await modalScenario('100139');
          const wrongModal=await modalScenario('999999');
          const duplicateModal=await modalScenario('100139',true);
          return {initial,before,clicked,blank,repeat,chosen,wrong,ship,named,ext,overwrite,actions:previousActions,modal,wrongModal,duplicateModal,modalActions:window.actions.slice(previousActions.length)};
        });
        assert.equal(result.initial.listReady,true);
        assert.deepEqual(result.before,[]);
        assert.equal(result.clicked.ok,true);
        assert.equal(result.blank.blankReady,true);
        assert.equal(result.repeat.ok,false);
        assert.deepEqual(result.chosen,{ok:true,number:'S12345678',customerName:'Test Customer'});
        assert.equal(result.wrong.ok,false);
        assert.deepEqual(result.ship,{ok:true,code:'A01'});
        assert.deepEqual(result.named,{ok:true,value:'TAWA SUPERMARKET, INC.1012'});
        assert.deepEqual(result.ext,{ok:true,value:'TESTPO #1012'});
        assert.equal(result.overwrite.ok,false);
        assert.deepEqual(result.actions,['new','lookup:100139','selected','ship-mode','ship-lookup','ship-selected','name:TAWA SUPERMARKET, INC.1012','external:TESTPO #1012']);
        assert.deepEqual(result.modal,{result:{ok:true,code:'19630'},code:'19630'});
        assert.equal(result.wrongModal.result.ok,false);
        assert.equal(result.duplicateModal.result.ok,false);
        assert.deepEqual(result.modalActions,['modal-selected:19630','modal-confirm:19630']);
        console.log('PASS automatic creation DOM and exact full Ship-to dialog');
      }finally{await page.close();}
    }

  } finally { await browser.close(); }
  await packagedReview();
  await packagedExtension('success', true);
  await packagedExtension('stale display', true);
  await packagedExtension('stale display', false);
})().catch(error => { console.error(error); process.exitCode = 1; });
