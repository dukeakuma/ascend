const hdr = env => ({
  'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || 'https://dukeakuma.github.io',
  'Access-Control-Allow-Headers': 'content-type,x-app-key',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Content-Type': 'application/json',
  'Vary': 'Origin'
});

const json = (env, obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: hdr(env) });

const plaidBase = env => env.PLAID_ENV === 'sandbox' ? 'https://sandbox.plaid.com' : 'https://production.plaid.com';

async function plaid(env, path, body) {
  const r = await fetch(plaidBase(env) + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_message || j.error_code || 'Plaid error ' + r.status);
  return j;
}

const getItems = async env => JSON.parse((await env.KV.get('items')) || '[]');
const putItems = (env, items) => env.KV.put('items', JSON.stringify(items));

function sameKey(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function syncItem(env, it) {
  const tx = JSON.parse((await env.KV.get('tx:' + it.item_id)) || '{}');
  let cursor = it.cursor || undefined;
  let more = true;
  let rounds = 0;
  while (more && rounds < 20) {
    const r = await plaid(env, '/transactions/sync', { access_token: it.access_token, cursor, count: 500 });
    for (const t of r.added.concat(r.modified)) {
      const pfc = t.personal_finance_category || {};
      tx[t.transaction_id] = {
        id: t.transaction_id,
        acct: t.account_id,
        amt: t.amount,
        d: t.date,
        n: t.merchant_name || t.name,
        c: pfc.primary || '',
        cd: pfc.detailed || '',
        p: !!t.pending
      };
    }
    for (const t of r.removed) delete tx[t.transaction_id];
    if (r.next_cursor) cursor = r.next_cursor;
    more = r.has_more;
    rounds++;
  }
  const cutoff = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  for (const k in tx) if (tx[k].d < cutoff) delete tx[k];
  await env.KV.put('tx:' + it.item_id, JSON.stringify(tx));
  it.cursor = cursor || null;
  return Object.values(tx);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: hdr(env) });
    if (!env.APP_KEY || !sameKey(req.headers.get('x-app-key') || '', env.APP_KEY)) return json(env, { error: 'Wrong app key' }, 401);
    const path = new URL(req.url).pathname;
    try {
      if (path === '/link-token' && req.method === 'POST') {
        const r = await plaid(env, '/link/token/create', {
          client_name: 'Ascend',
          user: { client_user_id: 'ascend-owner' },
          products: ['transactions'],
          transactions: { days_requested: 730 },
          country_codes: ['US'],
          language: 'en'
        });
        return json(env, { link_token: r.link_token });
      }
      if (path === '/exchange' && req.method === 'POST') {
        const b = await req.json();
        const r = await plaid(env, '/item/public_token/exchange', { public_token: b.public_token });
        const items = await getItems(env);
        items.push({ item_id: r.item_id, access_token: r.access_token, institution: String(b.institution || 'Bank').slice(0, 80), cursor: null });
        await putItems(env, items);
        return json(env, { ok: true, item_id: r.item_id });
      }
      if (path === '/summary' && req.method === 'GET') {
        const items = await getItems(env);
        const out = { env: env.PLAID_ENV === 'sandbox' ? 'sandbox' : 'production', items: [], accounts: [], transactions: [], errors: [] };
        for (const it of items) {
          try {
            const a = await plaid(env, '/accounts/get', { access_token: it.access_token });
            for (const x of a.accounts) {
              out.accounts.push({
                id: x.account_id,
                item: it.item_id,
                inst: it.institution,
                name: x.name,
                mask: x.mask,
                type: x.type,
                sub: x.subtype,
                cur: x.balances.current,
                avail: x.balances.available
              });
            }
            out.transactions.push(...(await syncItem(env, it)));
            out.items.push({ item_id: it.item_id, institution: it.institution });
          } catch (e) {
            out.errors.push(it.institution + ': ' + e.message);
            out.items.push({ item_id: it.item_id, institution: it.institution, error: true });
          }
        }
        await putItems(env, items);
        return json(env, out);
      }
      if (path === '/remove' && req.method === 'POST') {
        const b = await req.json();
        let items = await getItems(env);
        const it = items.find(i => i.item_id === b.item_id);
        if (it) {
          try { await plaid(env, '/item/remove', { access_token: it.access_token }); } catch (e) {}
          items = items.filter(i => i !== it);
          await putItems(env, items);
          await env.KV.delete('tx:' + it.item_id);
        }
        return json(env, { ok: true });
      }
      return json(env, { error: 'Not found' }, 404);
    } catch (e) {
      return json(env, { error: e.message }, 500);
    }
  }
};
