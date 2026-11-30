/**
 * Rule-based daily brief for one animal. Works with no AI provider, and is
 * also handed to the AI as "signals" when an AI brief is requested.
 *
 * Priority levels: ACTION (do something today), WATCH (keep an eye), INFO.
 */
import type { MedicationRoute, Species } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { weatherNoteForAnimal } from './weather';
import { rank } from './weather/livestock';

export type BriefLevel = 'ACTION' | 'WATCH' | 'INFO';
export type BriefPriority = { kind: string; icon: string; level: BriefLevel; title: string; detail: string };

const DAY = 86400000;
const CYCLE_DAYS: Partial<Record<Species, number>> = { COW: 21, BUFFALO: 21, GOAT: 21, SHEEP: 17, HORSE: 21, DONKEY: 23, CAMEL: 28 };
const days = (ms: number) => Math.round(ms / DAY);
const ONE: Partial<Record<Species, string>> = { COW: 'cow', BUFFALO: 'buffalo', GOAT: 'goat', SHEEP: 'sheep', CAMEL: 'camel', HORSE: 'horse', DONKEY: 'donkey', DOG: 'dog', CAT: 'cat', POULTRY: 'bird', RABBIT: 'rabbit' };
const ROUTE: Record<MedicationRoute, string> = { ORAL: 'by mouth', INJECTION_IM: 'IM injection', INJECTION_SC: 'SC injection', INJECTION_IV: 'IV injection', TOPICAL: 'on the skin', INTRAMAMMARY: 'into the udder', POUR_ON: 'pour-on', OTHER: 'as directed' };
const range = (s: string) => s.split('..').map((x) => Math.round(Number(x))).join('–');
const t = (d: Date | string) => new Date(d).getTime();
const fmt = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const when = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 0 ? `${-n} day${n === -1 ? '' : 's'} ago` : `in ${n} days`);

async function ruleBrief(animalId: number) {
  const now = Date.now();
  const a = await prisma.animal.findUnique({
    where: { id: animalId },
    include: {
      weightRecords: { orderBy: { recordedAt: 'desc' }, take: 10 },
      healthRecords: { orderBy: { recordedAt: 'desc' }, take: 20 },
      reproduction: { orderBy: { eventDate: 'desc' }, take: 10 },
      medications: {
        where: { status: 'ACTIVE' },
        include: { doses: { where: { scheduledAt: { gte: new Date(now - 7 * DAY), lte: new Date(now + 2 * DAY) } }, orderBy: { scheduledAt: 'asc' } } },
      },
    },
  });
  if (!a) return null;
  const name = a.name;
  const p: BriefPriority[] = []; // priorities
  const questions: string[] = [];
  const female = a.gender !== 'MALE';
  const ageDays = a.dateOfBirth ? days(now - t(a.dateOfBirth)) : null;

  // ---- medicines
  for (const m of a.medications) {
    const missed = m.doses.filter((d) => d.status === 'MISSED' || (d.status === 'PENDING' && d.scheduledAt.getTime() < now - 2 * 3600000));
    const next = m.doses.find((d) => d.status === 'PENDING' && d.scheduledAt.getTime() >= now - 2 * 3600000);
    if (missed.length) {
      p.push({ kind: 'MEDICINE', icon: 'alert-circle-outline', level: 'ACTION', title: `${missed.length} missed ${m.name} dose${missed.length > 1 ? 's' : ''}`, detail: `Last missed ${fmt(missed[missed.length - 1].scheduledAt)}. Ask your vet whether to give it late or continue the schedule.` });
      questions.push(`What should I do about ${name}'s missed ${m.name} dose?`);
    }
    if (next) {
      const hrs = Math.round((next.scheduledAt.getTime() - now) / 3600000);
      p.push({ kind: 'MEDICINE', icon: 'medkit-outline', level: hrs <= 12 ? 'ACTION' : 'INFO', title: `${m.name} ${m.dosage}`, detail: `Next dose ${hrs <= 0 ? 'now' : `in ${hrs} h`} (${ROUTE[m.route] || m.route.toLowerCase()}).${m.withdrawalDays ? ` Withdrawal ${m.withdrawalDays} days after the last dose.` : ''}` });
    }
  }
  if (a.medications.length && !questions.some((q) => q.includes('missed'))) questions.push(`Is ${name}'s current treatment working, and when does withdrawal end?`);

  // ---- health
  const recentIssue = a.healthRecords.find((h) => (h.type === 'ILLNESS' || h.type === 'INJURY') && now - t(h.recordedAt) < 14 * DAY);
  if (recentIssue) {
    p.push({ kind: 'HEALTH', icon: 'pulse-outline', level: (recentIssue.severity === 'HIGH' || recentIssue.severity === 'CRITICAL') ? 'ACTION' : 'WATCH', title: `Recovering: ${recentIssue.title}`, detail: `Logged ${when(-days(now - t(recentIssue.recordedAt)))}. Check appetite, temperature and behaviour daily.` });
    questions.push(`How is ${name} recovering from ${recentIssue.title.toLowerCase()}, and what signs mean I should call the vet?`);
  }
  const due = a.healthRecords.filter((h) => h.nextDueDate).map((h) => ({ h, in: days(t(h.nextDueDate as Date) - now) })).sort((x, y) => x.in - y.in)[0];
  if (due && due.in <= 14) {
    const label = due.h.type === 'VACCINATION' ? 'Vaccination' : due.h.type === 'DEWORMING' ? 'Deworming' : 'Follow-up';
    p.push({ kind: 'HEALTH', icon: 'calendar-outline', level: due.in <= 2 ? 'ACTION' : 'WATCH', title: `${label} due ${when(due.in)}`, detail: `${due.h.title} (${fmt(due.h.nextDueDate as Date)}).` });
  }

  // ---- weight
  const [w1, w2] = a.weightRecords;
  if (w1 && w2) {
    const span = Math.max(1, days(t(w1.recordedAt) - t(w2.recordedAt)));
    const adg = (w1.weightKg - w2.weightKg) / span;
    const pct = ((w1.weightKg - w2.weightKg) / w2.weightKg) * 100;
    if (pct <= -3) {
      p.push({ kind: 'WEIGHT', icon: 'trending-down-outline', level: pct <= -5 ? 'ACTION' : 'WATCH', title: `Lost ${Math.abs(pct).toFixed(1)}% weight`, detail: `${w2.weightKg} → ${w1.weightKg} kg in ${span} days. Check appetite, water, parasites and teeth.` });
      questions.push(`Why is ${name} losing weight and what should I change?`);
    } else {
      p.push({ kind: 'WEIGHT', icon: 'trending-up-outline', level: 'INFO', title: `Gaining ${(adg * 1000).toFixed(0)} g/day`, detail: `${w1.weightKg} kg on ${fmt(w1.recordedAt)}.` });
      questions.push(`Is ${name}'s growth on track for a ${ONE[a.species] || 'animal'} of this age?`);
    }
  }
  const lastWeigh = w1 ? days(now - t(w1.recordedAt)) : null;
  if (lastWeigh == null || lastWeigh > 35) {
    p.push({ kind: 'WEIGHT', icon: 'scale-outline', level: 'WATCH', title: lastWeigh == null ? 'No weight recorded yet' : `Last weighed ${lastWeigh} days ago`, detail: 'A monthly weigh-in keeps the growth chart and medicine doses accurate.' });
  }

  // ---- reproduction
  if (female && a.status === 'ACTIVE') {
    const preg = a.reproduction.find((r) => r.expectedDueDate && r.pregnancyResult !== 'NEGATIVE' && t(r.expectedDueDate as Date) > now - 7 * DAY);
    const lastBirth = a.reproduction.find((r) => r.eventType === 'BIRTH');
    if (preg && (!lastBirth || lastBirth.eventDate < preg.eventDate)) {
      const n = days(t(preg.expectedDueDate as Date) - now);
      p.push({ kind: 'BREEDING', icon: 'heart-outline', level: n <= 14 ? 'ACTION' : 'INFO', title: n < 0 ? `Due date passed ${-n} days ago` : `Due to give birth ${when(n)}`, detail: n <= 14 ? 'Prepare a clean, dry birthing area and watch for udder filling, restlessness and discharge.' : `Expected ${fmt(preg.expectedDueDate as Date)}.` });
      questions.push(n <= 30 ? `How do I prepare ${name} for giving birth?` : `What should ${name} eat during pregnancy?`);
    } else {
      const heat = a.reproduction.find((r) => r.eventType === 'HEAT');
      const cycle = CYCLE_DAYS[a.species];
      if (heat && cycle) {
        let next = new Date(heat.eventDate).getTime();
        while (next < now - 2 * DAY) next += cycle * DAY;
        const n = days(next - now);
        if (n <= 5) {
          p.push({ kind: 'BREEDING', icon: 'flame-outline', level: 'WATCH', title: `Next heat expected ${when(n)}`, detail: `Based on the last heat ${fmt(heat.eventDate)} and a ${cycle}-day cycle. Watch morning and evening.` });
          questions.push(`When is the best time to inseminate ${name}?`);
        }
      }
    }
  }

  // ---- age
  if (ageDays != null && ageDays < 90) {
    p.push({ kind: 'YOUNG', icon: 'happy-outline', level: 'WATCH', title: `${ageDays} days old`, detail: 'Young animals need colostrum/milk on time, a warm dry bed and daily checks for diarrhoea.' });
    questions.push(`What should a ${ageDays}-day-old ${ONE[a.species] || 'animal'} be eating now?`);
  }

  // ---- weather
  const weather = await weatherNoteForAnimal(a);
  let weatherNote = '';
  if (weather) {
    const [today, tomorrow] = weather.days;
    const worst = [today, tomorrow].filter(Boolean).map((d) => ({ d, heat: d.heatStress, cold: d.coldStress }));
    const hot = worst.find((x) => rank(x.heat) >= 1);
    const cold = worst.find((x) => rank(x.cold) >= 1);
    if (hot) {
      p.push({ kind: 'WEATHER', icon: 'sunny-outline', level: rank(hot.heat) >= 2 ? 'ACTION' : 'WATCH', title: `${hot.heat.toLowerCase()} heat stress ${hot.d === today ? 'today' : 'tomorrow'}`.replace(/^./, (c) => c.toUpperCase()), detail: `Feels like up to ${range(hot.d.feelsLikeC).split('–')[1]} °C (THI ${hot.d.thiMax}). Shade, extra water, work in the cool hours.` });
      questions.push(`How do I keep ${name} cool in this heat?`);
    } else if (cold) {
      p.push({ kind: 'WEATHER', icon: 'snow-outline', level: rank(cold.cold) >= 2 ? 'ACTION' : 'WATCH', title: `${cold.cold.toLowerCase()} cold stress ${cold.d === today ? 'tonight' : 'tomorrow'}`.replace(/^./, (c) => c.toUpperCase()), detail: `Feels as low as ${range(cold.d.feelsLikeC).split('–')[0]} °C. Dry bedding, shelter from wind, a little more feed.` });
      questions.push(`How do I protect ${name} from the cold tonight?`);
    }
    weatherNote = today
      ? `${weather.location.split(',')[0]}: ${today.condition.toLowerCase()}, ${range(today.tempC)} °C today${hot || cold ? '' : ', comfortable for this animal'}.`
      : '';
  }

  const levelOrder: Record<BriefLevel, number> = { ACTION: 0, WATCH: 1, INFO: 2 };
  p.sort((x, y) => levelOrder[x.level] - levelOrder[y.level]);
  const status = p.some((x) => x.level === 'ACTION') ? 'ACTION' : p.some((x) => x.level === 'WATCH') ? 'WATCH' : 'GOOD';
  const top = p[0];
  const headline =
    status === 'GOOD'
      ? `${name} looks on track today. Nothing urgent.`
      : status === 'ACTION'
        ? `${name} needs attention today: ${top.title.charAt(0).toLowerCase()}${top.title.slice(1)}.`
        : `${name} is fine, with ${p.filter((x) => x.level === 'WATCH').length} thing(s) to keep an eye on.`;

  questions.push(`Give me a feeding plan for ${name}.`);
  return {
    source: 'RULES',
    status,
    headline,
    priorities: p.slice(0, 8),
    todayActions: p.filter((x) => x.level === 'ACTION').map((x) => `${x.title}: ${x.detail}`),
    weatherNote,
    weather,
    suggestedQuestions: [...new Set(questions)].slice(0, 5),
    generatedAt: new Date().toISOString(),
  };
}

export { ruleBrief };
