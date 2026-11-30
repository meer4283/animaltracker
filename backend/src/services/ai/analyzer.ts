import type { AiReportType, Photo } from '@prisma/client';
import type { ContentBlock } from './types';
import { replyLanguageRule } from './languages';
import type { ExpertKey } from './experts';
import fs from 'fs/promises';
import { complete } from './client';
import { systemPromptFor } from './experts';
import { buildAnimalContext, contextToText } from './context';
import { AppError } from '../../lib/errors';

/** JSON schema the analyzer must return (enforced via structured outputs). */
const REPORT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['riskLevel', 'summary', 'findings', 'recommendations', 'watchFor', 'vetVisitRecommended', 'growthAssessment', 'medicationNotes', 'reproductionNotes'],
  properties: {
    riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] },
    summary: { type: 'string', description: '2-4 sentence plain-language overview for the owner' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'detail', 'severity'],
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          severity: { type: 'string', enum: ['INFO', 'WARNING', 'CRITICAL'] },
        },
      },
    },
    recommendations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'priority', 'timeframe'],
        properties: {
          action: { type: 'string' },
          priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
          timeframe: { type: 'string', description: 'e.g. "today", "within 1 week", "next weigh-in"' },
        },
      },
    },
    watchFor: { type: 'array', items: { type: 'string' }, description: 'warning signs the owner should monitor' },
    vetVisitRecommended: { type: 'boolean' },
    growthAssessment: { type: 'string', description: 'empty string if not applicable' },
    medicationNotes: { type: 'string', description: 'empty string if not applicable' },
    reproductionNotes: { type: 'string', description: 'empty string if not applicable' },
  },
};

const TASKS: Record<AiReportType, { expert: ExpertKey; task: string }> = {
  FULL_HEALTH: {
    expert: 'GENERAL_VET',
    task: 'Produce a complete health review of this animal: current condition, growth, active and recent treatments (including adherence and withdrawal periods), reproduction status if female, overdue preventive care (vaccination, deworming), and overall risk.',
  },
  GROWTH: {
    expert: 'GROWTH_ANALYST',
    task: 'Analyse the weight history month by month: average daily gain, trend changes, plateaus or losses, comparison with typical targets for this species/breed/age, and value gained since purchase. Set targets for the next 3 months.',
  },
  MEDICATION_REVIEW: {
    expert: 'MEDICAL',
    task: 'Review all medication courses: appropriateness for the recorded conditions, dose versus current body weight, missed/skipped doses and their impact, interactions, and when meat/milk withdrawal ends.',
  },
  REPRODUCTION: {
    expert: 'GYNECOLOGIST',
    task: 'Review the reproductive history: current status (open/served/pregnant), days to due date, intervals between services and births, fertility concerns, and what to do next (heat watch, AI timing, pregnancy check, pre-birth preparation).',
  },
  PHOTO: {
    expert: 'GENERAL_VET',
    task: 'Assess the attached photo together with the record: estimated body condition score, coat, posture, visible wounds, swellings, discharge, lameness signs or parasites. State clearly what cannot be judged from a photo.',
  },
};

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type AnalysisInput = {
  type: AiReportType;
  animalId: number;
  question?: string | null;
  photo?: Pick<Photo, 'mimeType' | 'takenAt' | 'caption'> | null;
  photoPath?: string | null;
  provider?: string | null;
  language?: string | null;
};

async function runAnalysis({ type, animalId, question, photo, photoPath, provider, language }: AnalysisInput) {
  const spec = TASKS[type];
  if (!spec) throw new AppError(400, `Unknown report type ${type}`);
  const snapshot = await buildAnimalContext(animalId);
  if (!snapshot) throw Object.assign(new AppError(404, 'Animal not found'), { retryable: false });

  const content: ContentBlock[] = [];
  if (type === 'PHOTO') {
    if (!photo || !photoPath) throw Object.assign(new AppError(400, 'Photo analysis needs a photo'), { retryable: false });
    if (!IMAGE_TYPES.has(photo.mimeType)) {
      throw Object.assign(new AppError(400, 'Photo analysis supports JPEG, PNG or WEBP images'), { retryable: false });
    }
    const data = (await fs.readFile(photoPath)).toString('base64');
    content.push({ type: 'image', source: { type: 'base64', media_type: photo.mimeType, data } });
    content.push({ type: 'text', text: `Photo taken ${photo.takenAt.toISOString().slice(0, 10)}${photo.caption ? `, caption: "${photo.caption}"` : ''}.` });
  }
  content.push({
    type: 'text',
    text: `${spec.task}${question ? `\n\nThe owner also asks: ${question}` : ''}\n\nReturn the report as JSON matching the required schema. Write every text field in plain language for the owner.`,
  });

  const result = await complete({
    system: [
      { type: 'text', text: systemPromptFor(spec.expert), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: contextToText(snapshot) },
      { type: 'text', text: replyLanguageRule(language) },
    ],
    messages: [{ role: 'user', content }],
    maxTokens: 16000,
    effort: 'high',
    format: { name: 'animal_health_report', schema: REPORT_SCHEMA },
  }, { provider });

  let report;
  try {
    report = JSON.parse(result.text);
  } catch {
    throw new AppError(502, 'AI returned an invalid report');
  }
  return { report, usage: result.usage, model: result.model, provider: result.provider, fellBack: result.fellBack };
}

export { runAnalysis, REPORT_SCHEMA, TASKS };
