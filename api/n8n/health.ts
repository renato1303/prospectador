import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireMethod, setJsonHeaders, verifyApiKey } from '../_lib/n8n.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setJsonHeaders(res);

  if (!requireMethod(req, res, 'GET')) {
    return;
  }

  if (!verifyApiKey(req, res)) {
    return;
  }

  return res.status(200).json({ ok: true });
}
