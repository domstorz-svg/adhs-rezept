import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodType } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, 'Ungültige Eingabe', 'VALIDATION');
  return r.data;
}

export const ip = (req: FastifyRequest) => req.ip;
export type Handler = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
