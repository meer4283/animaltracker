/**
 * Email templates. Every template returns { subject, html, text }.
 * HTML uses inline styles and tables only so it renders in Gmail/Outlook.
 * All user-supplied strings go through esc().
 */
import type { NotificationType, OtpPurpose, TeamRole } from '@prisma/client';
import env from '../../config/env';

export type EmailContent = { subject: string; html: string; text: string };

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

const ACCENT = { lime: '#D9F99D', pink: '#FBCFE8', peach: '#FED7AA', sky: '#BAE6FD', lavender: '#DDD6FE' };

function layout({ preheader, accent = ACCENT.lime, title, body, footer }: { preheader: string; accent?: string; title: string; body: string; footer?: string }) {
  const app = esc(env.APP_NAME);
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#F4F4F0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#141414">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F4F0;padding:32px 12px">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
    <tr><td style="padding:0 8px 16px;font-size:15px;font-weight:700">🐾 ${app}</td></tr>
    <tr><td style="background:#FFFFFF;border-radius:28px;overflow:hidden">
      <div style="height:10px;background:${accent}"></div>
      <div style="padding:32px 28px">
        <h1 style="margin:0 0 16px;font-size:26px;line-height:1.2;font-weight:700">${esc(title)}</h1>
        ${body}
      </div>
    </td></tr>
    <tr><td style="padding:18px 8px;font-size:12px;line-height:1.5;color:#7A7A72">${footer || `You received this email because you have an ${app} account.`}</td></tr>
  </table>
</td></tr></table></body></html>`;
}

const p = (text: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#3A3A35">${text}</p>`;

function codeBox(code: string, accent: string) {
  // Longer codes (invites) get tighter spacing so they never wrap on phones.
  const long = String(code).length > 6;
  return `<div style="margin:22px 0;padding:18px 8px;border-radius:20px;background:${accent};text-align:center;white-space:nowrap;font-size:${long ? 26 : 34}px;letter-spacing:${long ? 3 : 10}px;font-weight:700;font-family:'SF Mono',Menlo,Consolas,monospace">${esc(code)}</div>`;
}

function otpEmail({ name, code, purpose, minutes }: { name: string; code: string; purpose: OtpPurpose; minutes: number }): EmailContent {
  const reset = purpose === 'PASSWORD_RESET';
  const title = reset ? 'Reset your password' : 'Verify your email';
  const intro = reset
    ? 'Use this code in the app to set a new password.'
    : `Use this code in the app to confirm your email address for ${esc(env.APP_NAME)}.`;
  return {
    subject: `${code} is your ${env.APP_NAME} ${reset ? 'password reset' : 'verification'} code`,
    text: `Hi ${name},\n\n${reset ? 'Your password reset code' : 'Your verification code'} is ${code}. It expires in ${minutes} minutes.\n\nIf you didn't request this, you can ignore this email.`,
    html: layout({
      preheader: `Your code is ${code}`,
      accent: reset ? ACCENT.peach : ACCENT.lime,
      title,
      body:
        p(`Hi ${esc(name)},`) +
        p(intro) +
        codeBox(code, reset ? ACCENT.peach : ACCENT.lime) +
        p(`This code expires in <b>${minutes} minutes</b> and can only be used once.`) +
        p(`<span style="color:#7A7A72">If you didn't request this, you can safely ignore this email${reset ? ' - your password stays the same' : ''}.</span>`),
    }),
  };
}

const ROLE_COPY: Record<TeamRole, string> = {
  VIEWER: 'view animals, records and reports',
  EDITOR: 'view and add or edit records, doses and photos',
  MANAGER: 'view, edit and delete animals and records',
};

function invitationEmail({ inviterName, farmName, role, code, days, message, hasAccount }: {
  inviterName: string; farmName?: string | null; role: TeamRole; code: string; days: number; message?: string | null; hasAccount: boolean;
}): EmailContent {
  const farm = farmName || `${inviterName}'s farm`;
  return {
    subject: `${inviterName} invited you to ${farm} on ${env.APP_NAME}`,
    text: `${inviterName} invited you to join ${farm} as ${role}.\nYou'll be able to ${ROLE_COPY[role]}.\n${message ? `\nMessage: "${message}"\n` : ''}\nInvite code: ${code}\n\n${hasAccount ? 'Open the app → Profile → Team → Join with code.' : 'Install the app, create an account with this email, then go to Profile → Team → Join with code.'}\nThe code expires in ${days} days.`,
    html: layout({
      preheader: `Join ${farm} - invite code ${code}`,
      accent: ACCENT.lavender,
      title: `You're invited to ${farm}`,
      body:
        p(`<b>${esc(inviterName)}</b> invited you to join <b>${esc(farm)}</b> as <span style="background:${ACCENT.lavender};border-radius:999px;padding:3px 10px;font-weight:700;font-size:13px">${esc(role)}</span>`) +
        p(`You'll be able to ${ROLE_COPY[role]}.`) +
        (message
          ? `<div style="margin:0 0 14px;padding:14px 16px;border-left:4px solid ${ACCENT.lavender};background:#FAFAF7;border-radius:12px;font-size:14px;color:#3A3A35">“${esc(message)}”</div>`
          : '') +
        codeBox(code, ACCENT.lavender) +
        p(
          hasAccount
            ? 'Open the app, go to <b>Profile → Team → Join with code</b> and enter the code above.'
            : 'Install the app and create an account <b>with this email address</b>, then go to <b>Profile → Team → Join with code</b>.',
        ) +
        p(`<span style="color:#7A7A72">This invitation expires in ${days} days. Not expecting it? Just ignore this email.</span>`),
      footer: `${esc(inviterName)} invited this address to ${esc(env.APP_NAME)}. You don't need an account until you accept.`,
    }),
  };
}

const ALERT_ACCENT: Record<NotificationType, string> = {
  DOSE_DUE: ACCENT.sky,
  DOSE_MISSED: ACCENT.pink,
  REMINDER: ACCENT.lime,
  HEALTH_ALERT: ACCENT.pink,
  WEIGHT_ALERT: ACCENT.peach,
  AI_REPORT_READY: ACCENT.lavender,
  SYSTEM: ACCENT.lime,
  WEATHER_ALERT: ACCENT.sky,
  STOCK_ALERT: ACCENT.peach,
};
const ALERT_LABEL: Record<NotificationType, string> = {
  DOSE_DUE: 'Medicine due',
  DOSE_MISSED: 'Missed dose',
  REMINDER: 'Reminder',
  HEALTH_ALERT: 'Health alert',
  WEIGHT_ALERT: 'Weight alert',
  AI_REPORT_READY: 'AI report ready',
  SYSTEM: 'Update',
  WEATHER_ALERT: 'Weather',
  STOCK_ALERT: 'Stock',
};

function alertEmail({ name, type, title, body, animalName }: { name: string; type: NotificationType; title: string; body: string; animalName?: string | null }): EmailContent {
  const label = ALERT_LABEL[type] || 'Alert';
  return {
    // Titles like "Missed dose: Bella" already carry the label.
    subject: title.toLowerCase().startsWith(label.toLowerCase()) ? title : `${label}: ${title}`,
    text: `Hi ${name},\n\n${title}\n${body}\n\nOpen ${env.APP_NAME} to see details.\n\nTurn email alerts off in Profile → Email alerts.`,
    html: layout({
      preheader: body,
      accent: ALERT_ACCENT[type] || ACCENT.lime,
      title,
      body:
        `<div style="margin:0 0 16px"><span style="background:${ALERT_ACCENT[type] || ACCENT.lime};border-radius:999px;padding:4px 12px;font-weight:700;font-size:12px;letter-spacing:.3px;text-transform:uppercase">${esc(label)}</span>${
          animalName ? `<span style="margin-left:8px;font-size:13px;color:#7A7A72">${esc(animalName)}</span>` : ''
        }</div>` +
        p(`Hi ${esc(name)},`) +
        p(esc(body)) +
        p('Open the app to see details or mark it done.'),
      footer: `You get these because email alerts are on for your ${esc(env.APP_NAME)} account. Turn them off or pick which alerts to receive in <b>Profile → Email alerts</b>.`,
    }),
  };
}

function welcomeEmail({ name }: { name: string }): EmailContent {
  return {
    subject: `Welcome to ${env.APP_NAME}`,
    text: `Hi ${name},\n\nYour account is ready. Add your first animal, track weight and medicine, and ask the AI vet anything.\n`,
    html: layout({
      preheader: 'Your account is ready',
      title: `Welcome, ${name.split(' ')[0]}!`,
      body:
        p('Your account is ready. A few things to try first:') +
        `<ul style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:1.8;color:#3A3A35"><li>Add your first animal with a photo</li><li>Log weights to see month-wise growth</li><li>Set up a medicine course with dose alerts</li><li>Invite your team from <b>Profile → Team</b></li></ul>`,
    }),
  };
}

function accountDeletedEmail({ name, farmDeleted }: { name: string; farmDeleted: boolean }): EmailContent {
  const what = farmDeleted
    ? 'your account, your farm records (animals, flocks, health and medicine records, costs, stock, reminders, AI chats and uploaded guides) and all photos and files'
    : 'your account, your reminders, notifications and AI chats';
  return {
    subject: `Your ${env.APP_NAME} account was deleted`,
    text: `Hi ${name},

As you asked, we deleted ${what}. This can't be undone.

If you didn't do this, reply to this email right away.
`,
    html: layout({
      preheader: 'Your account and data were deleted',
      accent: ACCENT.pink,
      title: 'Your account was deleted',
      body:
        p(`Hi ${esc(name.split(' ')[0])}, as you asked, we deleted ${esc(what)}.`) +
        p('This can\'t be undone. You can create a new account at any time.') +
        p('<b>Didn\'t do this?</b> Reply to this email right away.'),
    }),
  };
}

export { otpEmail, invitationEmail, alertEmail, welcomeEmail, accountDeletedEmail, esc, ALERT_LABEL };
