import { z } from 'zod';

export const commentaryCategorySchema = z.enum([
  'dot', 'runs', 'boundary', 'six', 'wicket', 'extra', 'over', 'milestone', 'innings', 'pressure', 'result', 'general',
]);
export const commentaryToneSchema = z.enum(['neutral', 'excited', 'dramatic', 'informative', 'tense', 'celebratory']);

const categoryAliases: Record<string, string> = {
  live: 'general', ordinary: 'general', single: 'runs', double: 'runs', runs: 'runs',
  four: 'boundary', maximum: 'six', sixes: 'six', wicket_fall: 'wicket', extra: 'extra',
  over_complete: 'over', milestone: 'milestone', innings_transition: 'innings', match_result: 'result',
};
const toneAliases: Record<string, string> = {
  exciting: 'excited', energetic: 'excited', calm: 'neutral', factual: 'informative', pressure: 'tense',
};
const importanceAliases: Record<string, string> = {
  medium: 'normal', moderate: 'normal', routine: 'normal', minor: 'low', urgent: 'high', critical: 'high',
};
const normalizeEnum = (value: unknown, aliases: Record<string, string>) => {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase().replace(/[ -]+/g, '_');
  return aliases[normalized] ?? normalized;
};
const enumFallback = (value: unknown, aliases: Record<string, string>, allowed: readonly string[], fallback: string) => {
  const normalized = normalizeEnum(value, aliases);
  return typeof normalized === 'string' && allowed.includes(normalized) ? normalized : normalized === undefined ? undefined : fallback;
};

export const commentaryOutputSchema = z.object({
  commentary: z.string().trim().max(200).default(''),
  headline: z.string().trim().min(2).max(48).default('Match update'),
  skip: z.boolean().default(false),
  // Provider labels are metadata only. Unknown labels normalize to a safe canonical value;
  // the resulting output remains restricted to these Zod enums.
  category: z.preprocess(value => enumFallback(value, categoryAliases, commentaryCategorySchema.options, 'general'), commentaryCategorySchema).default('general'),
  tone: z.preprocess(value => enumFallback(value, toneAliases, commentaryToneSchema.options, 'neutral'), commentaryToneSchema).default('neutral'),
  importance: z.preprocess(value => enumFallback(value, importanceAliases, ['low', 'normal', 'high'], 'normal'), z.enum(['low', 'normal', 'high'])).default('normal'),
  language: z.string().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/).default('en'),
  highlights: z.array(z.string().trim().min(1).max(80)).max(3).default([]),
}).strict().superRefine((value, context) => {
  if (!value.skip && value.commentary.length === 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['commentary'], message: 'Commentary is required unless skip is true.' });
  }
});
export type CommentaryOutput = z.infer<typeof commentaryOutputSchema>;

export function parseCommentaryOutput(raw: string): CommentaryOutput {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('invalid_output:json'); }
  const parsed = commentaryOutputSchema.safeParse(value);
  if (!parsed.success) {
    const issuePaths = parsed.error.issues.map(issue => issue.path.join('.') || 'root').slice(0, 8);
    throw new Error(`invalid_output:${issuePaths.join(',')}`);
  }
  return parsed.data;
}
