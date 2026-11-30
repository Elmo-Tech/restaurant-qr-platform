import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PROD, checkContext, checkBuild, checkApp, checkEnvs, release, smoke } from '../../scripts/release/deploy-coolify-production.mjs';
const sha = 'a'.repeat(40);
const prev = 'b'.repeat(40);
const validApp = () => ({
  uuid: PROD.uuid, git_repository: PROD.repo, git_branch: 'main',
  docker_compose_location: PROD.compose, build_pack: 'dockercompose',
  status: 'running:healthy', fqdn: 'https://' + PROD.web + ',https://' + PROD.platform,
  settings: { is_auto_deploy_enabled: false, is_raw_compose_deployment_enabled: false },
});
const envs = (pin = prev) => [
  {key: 'WEB_HOST', value: PROD.web, is_preview: false},
  {key: 'PLATFORM_HOST', value: PROD.platform, is_preview: false},
  {key: 'RESTAURANT_BASE_DOMAIN', value: PROD.web, is_preview: false},
  {key: 'RESTAURANT_WILDCARD_HOST', value: '*.' + PROD.web, is_preview: false},
  {key: 'WAYTA_PROD_IMAGE_SHA', value: pin, is_preview: false},
];
const releaseEnv = () => ({
  GITHUB_REPOSITORY: PROD.repo, GITHUB_REF: 'refs/heads/main', GITHUB_SHA: sha,
  GITHUB_TOKEN: 'mock-github-token', WAYTA_COOLIFY_API_TOKEN: 'mock-coolify-token',
});
const build = () => ({head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success'});
const json = (body, status=200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
function mockApi({app=validApp(), oldSha=prev, latestSha=sha, builds=[build()], publicResponse=()=>new Response('ok',{status:200})}={}) {
  const calls=[];
  let pinned=oldSha;
  const original=globalThis.fetch;
  globalThis.fetch=async (url, opts={}) => {
    const p=new URL(url).pathname;
    const method=opts.method??'GET';
    calls.push({p, method, body: opts.body ? JSON.parse(opts.body):null});
    if (p.endsWith('/git/ref/heads/main')) return json({object:{sha:latestSha}});
    if (p.endsWith('/actions/workflows/wayta-publish-ghcr-production.yml/runs')) return json({workflow_runs: builds});
    if (p.endsWith('/applications/'+PROD.uuid) && method==='GET') return json(app);
    if (p.endsWith('/applications/'+PROD.uuid+'/envs') && method==='GET') return json(envs(pinned));
    if (p.endsWith('/applications/'+PROD.uuid+'/envs') && method==='PATCH') {
      pinned=JSON.parse(opts.body).value;
      return json({key:'WAYTA_PROD_IMAGE_SHA'},201);
    }
    if (p==='/api/v1/deploy' && method==='POST') return json({deployments:[{resource_uuid:PROD.uuid,deployment_uuid:'mock-deploy'}]});
    if (p.endsWith('/deployments/mock-deploy')) return json({status:'finished'});
    if (p==='/' || p==='/login') return publicResponse(url, opts);
    throw new Error('Unexpected: '+method+' '+p);
  };
  return {calls, restore:()=>{ globalThis.fetch=original; }};
}
test('approved new production hosts are pinned across release workflow, Compose, and gateway', () => {
  assert.equal(PROD.web, 'waytaapp.com');
  assert.equal(PROD.platform, 'control.waytaapp.com');
  const workflow = readFileSync(new URL('../../.github/workflows/wayta-publish-ghcr-production.yml', import.meta.url), 'utf8');
  const compose = readFileSync(new URL('../../infra/docker/compose.coolify.prod.prebuilt.yml', import.meta.url), 'utf8');
  const gateway = readFileSync(new URL('../../infra/docker/nginx/gateway.conf.template', import.meta.url), 'utf8');
  assert.match(workflow, /PROD_WEB_HOST: waytaapp\.com/);
  assert.match(workflow, /PROD_PLATFORM_HOST: control\.waytaapp\.com/);
  assert.match(workflow, /NEXT_PUBLIC_API_URL=https:\/\/\$\{\{ env\.PROD_WEB_HOST \}\}/);
  assert.match(workflow, /NEXT_PUBLIC_API_URL=https:\/\/\$\{\{ env\.PROD_PLATFORM_HOST \}\}/);
  assert.match(compose, /WEB_HOST=waytaapp\.com/);
  assert.match(compose, /PLATFORM_HOST=control\.waytaapp\.com/);
  assert.match(gateway, /server_name wayta\.elmotechsoft\.online;/);
  assert.match(gateway, /return 308 https:\/\/waytaapp\.com\$request_uri;/);
  assert.match(gateway, /server_name wayta-control\.elmotechsoft\.online;/);
  assert.match(gateway, /return 308 https:\/\/control\.waytaapp\.com\$request_uri;/);
  // Old Evolution callbacks must still reach the API directly, not rely on POST redirects.
  const legacyWebServer = gateway.split('server_name wayta.elmotechsoft.online;')[1].split('server_name wayta-control.elmotechsoft.online;')[0];
  assert.match(legacyWebServer, /location \^~ \/api\/v1\/whatsapp-tracking\/webhook\//);
  assert.match(legacyWebServer, /proxy_pass \$api_upstream;/);
});
test('must run against main in the correct repository with both credentials',()=>{
  assert.equal(checkContext(releaseEnv()),sha);
  assert.throws(()=>checkContext({...releaseEnv(),GITHUB_REF:'refs/heads/development'}),/main/);
  assert.throws(()=>checkContext({...releaseEnv(),WAYTA_COOLIFY_API_TOKEN:undefined}),/Missing/);
});
test('image build must be successful, for main and the exact SHA',()=>{
  assert.doesNotThrow(()=>checkBuild([build()],sha));
  assert.throws(()=>checkBuild([{...build(),head_sha:prev}],sha),/No successful/);
  assert.throws(()=>checkBuild([{...build(),event:'pull_request'}],sha),/No successful/);
  assert.throws(()=>checkBuild([{...build(),conclusion:'failure'}],sha),/No successful/);
});
test('Coolify app safety: exact UUID, hosts, compose and manual-only settings',()=>{
  assert.doesNotThrow(()=>checkApp(validApp()));
  assert.throws(()=>checkApp({...validApp(),uuid:'development'}),/mismatch/);
  assert.throws(()=>checkApp({...validApp(),docker_compose_location:'/infra/docker/compose.coolify.yml'}),/prebuilt/);
  assert.throws(()=>checkApp({...validApp(),fqdn:'https://'+PROD.web}),/domains/);
  assert.throws(()=>checkApp({...validApp(),settings:{...validApp().settings,is_auto_deploy_enabled:true}}),/Auto deploy/);
});
test('Coolify envs must have one readable production SHA and correct hosts',()=>{
  assert.equal(checkEnvs(envs()),prev);
  assert.throws(()=>checkEnvs([...envs(),{key:'WAYTA_PROD_IMAGE_SHA',value:sha}]),/one readable/);
  assert.throws(()=>checkEnvs(envs('*****')),/unavailable/);
  assert.throws(()=>checkEnvs(envs().map(e=>e.key==='WEB_HOST'?{...e,value:'wrong.example'}:e)),/host variables/);
  assert.throws(()=>checkEnvs(envs().filter(e=>e.key!=='RESTAURANT_BASE_DOMAIN')), /RESTAURANT_BASE_DOMAIN/);
  assert.throws(()=>checkEnvs(envs().filter(e=>e.key!=='RESTAURANT_WILDCARD_HOST')), /RESTAURANT_WILDCARD_HOST/);
  assert.throws(()=>checkEnvs(envs().map(e=>e.key==='RESTAURANT_BASE_DOMAIN'?{...e,value:'evil.com'}:e)),/Restaurant subdomain/);
  assert.throws(()=>checkEnvs(envs().map(e=>e.key==='RESTAURANT_WILDCARD_HOST'?{...e,value:'*'}:e)),/Restaurant subdomain/);
  assert.throws(()=>checkEnvs([...envs(),{key:'WAYTA_API_PUBLIC_URL',value:'https://wayta.elmotechsoft.online'}]),/WAYTA_API_PUBLIC_URL/);
  assert.doesNotThrow(()=>checkEnvs([...envs(),{key:'WAYTA_API_PUBLIC_URL',value:'https://waytaapp.com'}]));
  assert.doesNotThrow(()=>checkEnvs([...envs(),{key:'WAYTA_API_PUBLIC_URL',value:'https://waytaapp.com/'}]));

});
test('promotes exactly one SHA and deploys only the allowlisted app',async()=>{
  const m=mockApi();
  try {
    const result=await release(releaseEnv());
    assert.equal(result.deploymentUuid,'mock-deploy');
    const writes=m.calls.filter(c=>c.method!=='GET');
    assert.deepEqual(writes.map(x=>x.method),['PATCH','POST']);
    assert.deepEqual(writes[0].body,{key:'WAYTA_PROD_IMAGE_SHA',value:sha});
    assert.deepEqual(writes[1].body,{uuid:PROD.uuid,force:false});
  } finally {m.restore();}
});
test('skips deployment when the current release is already pinned',async()=>{
  const m=mockApi({oldSha:sha});
  try {
    assert.equal((await release(releaseEnv())).skipped,true);
    assert.equal(m.calls.filter(c=>c.method!=='GET').length,0);
  } finally {m.restore();}
});
test('refuses deployment when main has moved or no build succeeded',async()=>{
  for(const p of [{latestSha:prev},{builds:[]}]) {
    const m=mockApi(p);
    try {
      await assert.rejects(release(releaseEnv()));
      assert.equal(m.calls.filter(c=>c.method!=='GET').length,0);
    } finally {m.restore();}
  }
});
test('refuses source-building Compose without writes',async()=>{
  const m=mockApi({app:{...validApp(),docker_compose_location:'/infra/docker/compose.coolify.yml'}});
  try {
    await assert.rejects(release(releaseEnv()),/prebuilt/);
    assert.equal(m.calls.filter(c=>c.method!=='GET').length,0);
  } finally {m.restore();}
});

function fakeSmokeClock() {
  let elapsed = 0;
  const waits = [];
  return {
    waits,
    get elapsed() { return elapsed; },
    advance(ms) { elapsed += ms; },
    options: {
      now: () => elapsed,
      wait: async ms => { waits.push(ms); elapsed += ms; },
    },
  };
}

test('transient HTTPS failure recovers without a second deploy or SHA update', async () => {
  const clock = fakeSmokeClock();
  let web = 0;
  const m = mockApi({publicResponse: url => new Response('fixture', {
    status: new URL(url).hostname === PROD.web && ++web <= 2 ? 503 : 200,
  })});
  try {
    const result = await release(releaseEnv(), {smokeOptions: clock.options});
    assert.equal(result.deploymentUuid, 'mock-deploy');
    assert.deepEqual(clock.waits, [10_000, 10_000]);
    assert.deepEqual(m.calls.filter(c => c.method !== 'GET').map(c => c.method), ['PATCH', 'POST']);
    assert.equal(m.calls.filter(c => c.p === '/').length, 3);
    assert.equal(m.calls.filter(c => c.p === '/login').length, 3);
  } finally { m.restore(); }
});

test('network timeout and gateway errors are retried without logging response bodies', async () => {
  const clock = fakeSmokeClock();
  let web = 0;
  let platform = 0;
  const m = mockApi({publicResponse: url => {
    if (new URL(url).hostname === PROD.web) {
      web++;
      if (web === 1) throw new TypeError('synthetic network failure');
      return new Response('fixture', {status: web === 2 ? 502 : 200});
    }
    return new Response('fixture', {status: ++platform === 1 ? 504 : 200});
  }});
  try {
    await smoke(clock.options);
    assert.deepEqual(clock.waits, [10_000, 10_000]);
    assert.equal(web, 3);
    assert.equal(platform, 3);
  } finally { m.restore(); }
});

test('both hosts must succeed in the same round', async () => {
  const clock = fakeSmokeClock();
  let web = 0;
  let platform = 0;
  const m = mockApi({publicResponse: url => new Response('fixture', {
    status: new URL(url).hostname === PROD.web
      ? (++web === 2 ? 503 : 200)
      : (++platform === 1 ? 503 : 200),
  })});
  try {
    await smoke(clock.options);
    assert.equal(web, 3);
    assert.equal(platform, 3);
    assert.deepEqual(clock.waits, [10_000, 10_000]);
  } finally { m.restore(); }
});

test('permanent 404 fails immediately and does not retry deployment', async () => {
  const clock = fakeSmokeClock();
  const m = mockApi({publicResponse: url => new Response('fixture', {
    status: new URL(url).hostname === PROD.web ? 404 : 200,
  })});
  try {
    await assert.rejects(release(releaseEnv(), {smokeOptions: clock.options}), /non-retryable.*waytaapp\.com: HTTP 404/);
    assert.deepEqual(clock.waits, []);
    assert.deepEqual(m.calls.filter(c => c.method !== 'GET').map(c => c.method), ['PATCH', 'POST']);
  } finally { m.restore(); }
});

test('persistent 503 fails after one shared 180-second budget and never redeploys', async () => {
  const clock = fakeSmokeClock();
  const m = mockApi({publicResponse: url => new Response('fixture', {
    status: new URL(url).hostname === PROD.web ? 503 : 200,
  })});
  try {
    await assert.rejects(release(releaseEnv(), {smokeOptions: clock.options}), /after 180s.*waytaapp\.com: HTTP 503/);
    assert.equal(clock.elapsed, 180_000);
    assert.equal(clock.waits.length, 18);
    assert.equal(m.calls.filter(c => c.p === '/').length, 18);
    assert.equal(m.calls.filter(c => c.p === '/login').length, 18);
    assert.deepEqual(m.calls.filter(c => c.method !== 'GET').map(c => c.method), ['PATCH', 'POST']);
  } finally { m.restore(); }
});

test('slow probes consume the same budget as retry delays; no new round after deadline', async () => {
  const clock = fakeSmokeClock();
  let web = 0;
  const m = mockApi({publicResponse: (url, opts) => {
    assert.ok(opts.signal instanceof AbortSignal);
    if (new URL(url).hostname === PROD.web) {
      web++;
      clock.advance(Math.min(20_000, 180_000 - clock.elapsed));
      return new Response('fixture', {status:503});
    }
    return new Response('fixture', {status:200});
  }});
  try {
    await assert.rejects(smoke(clock.options), /after 180s/);
    assert.equal(clock.elapsed, 180_000);
    assert.equal(web, 6);
  } finally { m.restore(); }
});
