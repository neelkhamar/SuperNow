import { z } from 'zod';
import type { CodeResults } from '../servicenow/code-search';
import type { TokenResult } from '../servicenow/token';

const messageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('palette.toggle') }),
  z.object({ type: z.literal('token.get') }),
  z.object({ type: z.literal('tab.open'), path: z.string(), mode: z.enum(['new', 'current']) }),
  z.object({ type: z.literal('sn.request'), tabId: z.number().int(), name: z.string() }),
  z.object({ type: z.literal('xml.editor') }),
  z.object({ type: z.literal('codeSearch.open') }),
  z.object({ type: z.literal('code.search'), tabId: z.number().int(), term: z.string().min(1).max(200) }),
]);

export type Message = z.infer<typeof messageSchema>;
export type OpenMode = Extract<Message, { type: 'tab.open' }>['mode'];

export interface Answers {
  'palette.toggle': null;
  'token.get': TokenResult;
  'tab.open': null;
  'sn.request': unknown;
  'xml.editor': null;
  'codeSearch.open': null;
  'code.search': CodeResults;
}

/** The worker's answer when the tab an extension page asks through is gone or shows no instance. */
export const NO_INSTANCE_TAB = 'Open this instance in a tab first';

export type Answer<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export type MessageOf<T extends Message['type']> = Extract<Message, { type: T }>;

/** The receiver answered, but refused or failed. A missing receiver throws a different error. */
export class MessageFailed extends Error {
  override name = 'MessageFailed';
}

/** Answers every message. An unknown one gets an error, never silence. */
export async function answerMessage<T extends Message['type']>(
  raw: unknown,
  handlers: { [K in T]: (message: MessageOf<K>) => Promise<Answers[K]> },
): Promise<Answer> {
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success || !(parsed.data.type in handlers)) return { ok: false, error: 'Unknown message' };
  const handler = handlers[parsed.data.type as T] as (message: Message) => Promise<unknown>;
  try {
    return { ok: true, data: await handler(parsed.data) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/** Unwraps an answer, or throws. */
export async function readAnswer<T extends Message['type']>(
  sent: Promise<unknown>,
): Promise<Answers[T]> {
  const answer = (await sent) as Answer<Answers[T]> | undefined;
  if (!answer) throw new MessageFailed('No answer');
  if (!answer.ok) throw new MessageFailed(answer.error);
  return answer.data;
}
