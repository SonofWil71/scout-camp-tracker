// Send to Claude — writes one row in the Notion "Scout Camp reports" inbox.
// Same idea as the F&I app's "Send to an AI agent": the app POSTs here, this
// creates the Notion row, and Claude picks it up from that database.
//
// Setup (once): create the reports database in Notion, share it with the same
// Notion connection the app uses, and set REPORTS_DATABASE_ID in Vercel.
// Until REPORTS_DATABASE_ID is set this returns 503 and the app falls back to
// the phone's share sheet, so nothing is lost.
//
// Expected properties in the reports database (names matter):
//   Report (title) · Kind (select: Problem / Idea / Question)
//   Status (select: New / Picked up / Done) · Item (text) · Screen (text)
//   Trip (text) · Version (text) · Photo URL (url)
// The full auto-captured context goes in the page body.

const MAX = 2000; // Notion's limit per rich-text piece

function text(s) {
  return [{ type: 'text', text: { content: String(s || '').slice(0, MAX) } }];
}
function chunks(s) {
  const out = [];
  const str = String(s || '');
  for (let i = 0; i < str.length && out.length < 50; i += MAX) out.push(str.slice(i, i + MAX));
  return out;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', 'https://scout-camp-tracker.vercel.app');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-key');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const APP_KEY = process.env.APP_KEY;
  if (APP_KEY && req.headers['x-app-key'] !== APP_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const token = process.env.NOTION_TOKEN;
  const dbId = process.env.REPORTS_DATABASE_ID;
  if (!token || !dbId) {
    return res.status(503).json({ error: 'not_set_up', message: 'Reports inbox not set up (REPORTS_DATABASE_ID)' });
  }

  const b = req.body || {};
  const kinds = ['Problem', 'Idea', 'Question'];
  const kind = kinds.includes(b.kind) ? b.kind : 'Problem';
  const firstLine = String(b.text || '').split('\n')[0].trim();
  const title = (firstLine || (kind + (b.item ? ' about ' + b.item : ''))).slice(0, 120);

  const properties = {
    'Report':  { title: text(title) },
    'Kind':    { select: { name: kind } },
    'Status':  { select: { name: 'New' } },
    'Item':    { rich_text: text(b.item) },
    'Screen':  { rich_text: text(b.screen) },
    'Trip':    { rich_text: text(b.trip) },
    'Version': { rich_text: text(b.version) },
  };
  if (b.photoUrl && /^https:\/\/res\.cloudinary\.com\//.test(b.photoUrl)) {
    properties['Photo URL'] = { url: b.photoUrl };
  }

  const children = [];
  if (b.text) {
    chunks(b.text).forEach(c => children.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: text(c) } }));
  }
  if (properties['Photo URL']) {
    children.push({ object: 'block', type: 'image', image: { type: 'external', external: { url: b.photoUrl } } });
  }
  chunks(b.context).forEach(c => children.push({ object: 'block', type: 'code', code: { language: 'plain text', rich_text: text(c) } }));

  try {
    const r = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ parent: { database_id: dbId }, properties, children }),
    });
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({ error: 'notion', message: data.message || 'Notion refused the report' });
    return res.status(200).json({ ok: true, id: data.id });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
