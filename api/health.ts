interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: Record<string, unknown>) => void;
}

export default function handler(_req: unknown, res: VercelRes) {
  res.status(200).json({ ok: true, service: 'farmo-hub-vercel' });
}
