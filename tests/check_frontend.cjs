const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const html = fs.readFileSync('portal/index.html', 'utf8');
const homepage = fs.readFileSync('portal/index.js', 'utf8');
assert.match(html, /<script src="\.\/config\.js"><\/script>[\s\S]*<script type="module" src="\.\/index\.js"><\/script>/);
for (const [index, match] of [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].entries()) {
  if (!match[2].trim()) continue;
  if (/type="module"/.test(match[1])) {
    const result = spawnSync(process.execPath, ['--check', '--input-type=module'], {input: match[2], encoding: 'utf8'});
    if (result.status !== 0) throw new Error(result.stderr);
  } else new vm.Script(match[2], {filename: `portal-script-${index}.js`});
}
for (const [file, source] of [['index.js', homepage], ['setup.js', fs.readFileSync('portal/setup.js', 'utf8')]]) {
  const result = spawnSync(process.execPath, ['--check', '--input-type=module'], {input: source, encoding: 'utf8'});
  if (result.status !== 0) throw new Error(file + '\n' + result.stderr);
}
console.log('Frontend scripts passed syntax checks');

const connectionCode = homepage.slice(homepage.indexOf('const portalPort = window.location.port'), homepage.indexOf('const mixedProxyEl ='));
assert.ok(connectionCode.includes('const fillConnectionInfo'));
for (const address of ['http://localhost:9090', 'http://example.com:18080', 'https://portal.example.com', 'https://portal.example.com:8443', 'http://[::1]:18080']) {
  const location = new URL(address);
  const elements = new Map();
  const document = {getElementById(id) {
    if (!elements.has(id)) elements.set(id, {});
    return elements.get(id);
  }};
  vm.runInNewContext(connectionCode + '\nsecret="test-api-key"; fillConnectionInfo();', {
    config: {dashPort: '9097', portalPort: '9090'}, window: {location},
    host: location.hostname, protocol: location.protocol.slice(0, -1), document, URLSearchParams
  });
  const port = location.port || (location.protocol === 'https:' ? '443' : '80');
  assert.equal(elements.get('portal-port').textContent, port);
  assert.doesNotMatch(elements.get('info').innerHTML, /Secret|控制地址|test-api-key/);
  for (const id of ['link-metacubexd', 'link-zashboard', 'link-yacd']) {
    const target = new URL(elements.get(id).href);
    assert.equal(target.origin, location.origin);
    const params = id === 'link-yacd' ? target.searchParams : new URLSearchParams(target.hash.split('?')[1]);
    assert.equal(params.get('port'), port);
    assert.equal(params.get('secret'), 'test-api-key');
    if (id === 'link-yacd') assert.equal(params.get('hostname'), location.origin);
    else {
      assert.equal(params.get('hostname'), location.hostname);
      assert.equal(params.get(location.protocol.slice(0, -1)), 'true');
      assert.equal(params.has(location.protocol === 'https:' ? 'http' : 'https'), false);
    }
  }
}
console.log('PASS: dashboard links follow public HTTP/HTTPS origin and port; homepage hides API credentials');

async function checkLatency() {
  const select = (from, to) => homepage.slice(homepage.indexOf(from), homepage.indexOf(to, homepage.indexOf(from)));
  const elements = new Map();
  const document = {getElementById(id) {
    if (!elements.has(id)) elements.set(id, {
      dataset: {}, setAttribute() {}, addEventListener(type, callback) { this[type] = callback; }
    });
    return elements.get(id);
  }};
  const bootstrap = select('const bootstrapPortal =', 'const data = await bootstrapSubscriptionsUI()');
  assert.match(bootstrap, /fetchLatencyCache\(latencyMode\)/);
  assert.doesNotMatch(bootstrap, /triggerLatencyRefresh|setInterval/);

  const value = () => elements.get('latency-grid').innerHTML;
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const queued = [];
  const puts = [];
  const time = '2026-01-01 12:00:00';
  const cached = {
    mode: 'browser', checkedAtEpoch: 1, checkedAtShanghai: time,
    sites: [{key: 'github', reachable: true, latencyMs: 182}]
  };
  const sites = [
    {key: 'youtube', status: 'ok', reachable: true, latencyMs: 261},
    {key: 'github', status: 'http-error', reachable: false, httpCode: '403', latencyMs: 3},
    {key: 'tmdb', status: 'dns-error', reachable: false},
    {key: 'baidu', status: 'timeout', reachable: false}
  ].map((site) => ({...site, checkedAtShanghai: time}));
  const ok = (data) => ({ok: true, json: async () => data});
  let taskId;
  let reads = 0;
  let polls = 0;
  let returnOldCache;
  const fetchWithAuth = async (path, options) => {
    if (options.method === 'PUT') {
      puts.push(path);
      taskId = path.split('/').pop();
      return ok({});
    }
    if (path === '/latency-router.json') {
      return ok({mode: 'router', checkedAtEpoch: 2, sites: [
        {key: 'github', status: 'connection-error', reachable: false, checkedAtShanghai: time}
      ]});
    }
    if (path === '/latency-browser.json') {
      reads += 1;
      if (reads === 1) return ok(cached);
      return new Promise((resolve) => { returnOldCache = () => resolve(ok(cached)); });
    }
    assert.equal(path, `/tasks/${taskId}.json`);
    polls += 1;
    if (polls === 1) return ok({mode: 'browser', requestId: 'old', state: 'success', sites: []});
    return ok({
      mode: 'browser', requestId: taskId, checkedAtEpoch: polls + 1,
      state: polls === 2 ? 'running' : 'success', sites: polls === 2 ? sites.slice(0, 1) : sites
    });
  };
  const script = [
    select('const latencyModeBtn =', "const app = document.getElementById('app')"),
    select('const fetchLatencyCache =', 'const waitForTask ='),
    select("latencyModeBtn.addEventListener('click',", 'const subsModal ='),
    'renderLatency(); fetchLatencyCache(latencyMode);'
  ].join('\n');
  await vm.runInNewContext(script, {
    document, fetchWithAuth, localStorage: {getItem: () => 'browser', setItem() {}},
    escapeHtml: String, sleep: () => new Promise((resolve) => queued.push(resolve))
  });
  assert.match(value(), /182 ms/);
  assert.match(value(), /旧版缓存 · 2026-01-01 12:00:00/);
  assert.deepEqual(puts, []);

  const refresh = elements.get('refresh-latency');
  const toggle = elements.get('toggle-latency-mode');
  const pending = refresh.click();
  await refresh.click();
  await flush();
  assert.equal(puts.length, 1);
  assert.equal(refresh.disabled, true);
  assert.match(value(), /182 ms/);
  queued.shift()();
  await flush();
  assert.equal(refresh.disabled, true);
  assert.match(value(), /261 ms/);
  assert.match(value(), /182 ms/);

  toggle.click();
  await flush();
  assert.equal(refresh.disabled, false);
  assert.match(value(), /连接失败/);
  assert.doesNotMatch(value(), /261 ms/);
  toggle.click();
  await flush();
  assert.equal(refresh.disabled, true);
  queued.shift()();
  await pending;
  returnOldCache();
  await flush();
  assert.equal(refresh.disabled, false);
  assert.match(value(), /261 ms/);
  assert.match(value(), /HTTP 403 · 3 ms/);
  assert.match(value(), /DNS 解析失败/);
  assert.match(value(), /超时/);
  assert.doesNotMatch(value(), /182 ms/);
  assert.equal(puts.length, 1);
  console.log('PASS: latency cache, partial results, per-mode controls and stale response protection');
}

checkLatency().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
