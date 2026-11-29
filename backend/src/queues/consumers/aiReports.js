const { prisma } = require('../../lib/prisma');
const logger = require('../../lib/logger');
const { runAnalysis } = require('../../services/ai/analyzer');
const { isRetryable } = require('../../services/ai/client');
const { pathFromUrl } = require('../../middleware/upload');
const { logActivity } = require('../../services/activity');
const { notify } = require('../../services/notify');

const LABELS = {
  FULL_HEALTH: 'Health review',
  GROWTH: 'Growth analysis',
  MEDICATION_REVIEW: 'Medication review',
  REPRODUCTION: 'Reproduction review',
  PHOTO: 'Photo assessment',
};

/** Queue: ai.reports  payload: { reportId } */
async function handleAiReport({ reportId }, { attempts, maxAttempts }) {
  const report = await prisma.aiReport.findUnique({ where: { id: reportId }, include: { photo: true, animal: true } });
  if (!report || report.status === 'COMPLETED') return; // idempotent

  // Claim the job atomically so a duplicate delivery doesn't run it twice.
  const claimed = await prisma.aiReport.updateMany({
    where: { id: reportId, status: { in: ['QUEUED', 'FAILED'] } },
    data: { status: 'PROCESSING', attempts: { increment: 1 } },
  });
  if (!claimed.count && report.status === 'PROCESSING' && attempts === 1) return;

  try {
    const { report: result, model, usage, provider, fellBack } = await runAnalysis({
      type: report.type,
      animalId: report.animalId,
      question: report.question,
      photo: report.photo,
      photoPath: report.photo ? pathFromUrl(report.photo.url) : null,
      provider: report.provider || undefined,
    });

    await prisma.aiReport.update({
      where: { id: reportId },
      data: {
        status: 'COMPLETED',
        provider,
        model,
        riskLevel: result.riskLevel,
        summary: result.summary,
        result: { ...result, provider, model, usage, fellBack },
        error: null,
        completedAt: new Date(),
      },
    });
    const label = LABELS[report.type];
    await logActivity({
      animalId: report.animalId,
      userId: report.userId,
      type: 'AI_REPORT',
      title: `AI ${label.toLowerCase()} · ${result.riskLevel.toLowerCase()} risk`,
      description: result.summary,
      refType: 'ai_report',
      refId: reportId,
    });
    const urgent = ['HIGH', 'URGENT'].includes(result.riskLevel);
    await notify({
      userId: report.userId,
      animalId: report.animalId,
      type: urgent ? 'HEALTH_ALERT' : 'AI_REPORT_READY',
      title: urgent ? `${report.animal.name}: ${result.riskLevel.toLowerCase()} risk found` : `${label} ready for ${report.animal.name}`,
      body: result.summary.slice(0, 1000),
      data: { reportId, screen: 'AiReport' },
    });
    logger.info({ reportId, risk: result.riskLevel }, 'AI report completed');
  } catch (err) {
    const retry = isRetryable(err, err.provider) && attempts < maxAttempts;
    await prisma.aiReport.update({
      where: { id: reportId },
      data: { status: retry ? 'QUEUED' : 'FAILED', error: String(err.message).slice(0, 2000) },
    });
    if (!retry) {
      await notify({
        userId: report.userId,
        animalId: report.animalId,
        type: 'SYSTEM',
        title: `AI analysis failed for ${report.animal.name}`,
        body: 'The analysis could not be completed. Please try again later.',
        data: { reportId, screen: 'AiReport' },
      });
      err.retryable = false;
    }
    throw err;
  }
}

module.exports = { handleAiReport };
