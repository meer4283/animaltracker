import { z } from 'zod';

const id = z.coerce.number().int().positive();
const date = z.coerce.date();
const optStr = (max: number) => z.string().trim().max(max).nullable().optional();
const optNum = z.coerce.number().nullable().optional();

const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

type Page = { page: number; limit: number };
const pageArgs = ({ page, limit }: Page) => ({ skip: (page - 1) * limit, take: limit });
const pageMeta = ({ page, limit }: Page, total: number) => ({ page, limit, total, pages: Math.ceil(total / limit) });

const DAY = 24 * 3600 * 1000;
const ageInMonths = (dob: Date | string | null | undefined) => {
  if (!dob) return null;
  const d = new Date(dob);
  const now = new Date();
  return (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
};

export { z, id, date, optStr, optNum, pagination, pageArgs, pageMeta, DAY, ageInMonths };
