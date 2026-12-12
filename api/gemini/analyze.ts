import { handleGeminiAnalyze } from '../../server/geminiCore.mjs';

interface VercelReq {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: Record<string, unknown>) => void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;

  let parsedBody = req.body;
  if (typeof req.body === 'string') {
    try {
      parsedBody = JSON.parse(req.body);
    } catch {
      res.status(400).json({ error: 'Format JSON tidak valid.' });
      return;
    }
  }

  const result = await handleGeminiAnalyze({
    authorizationHeader: authHeader,
    body: parsedBody,
  });
  res.status(result.status).json(result.body);
}
