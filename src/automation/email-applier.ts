import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';
import {
  addApplicationLog,
  ApplicationLog,
  getAutomationSettings,
  getProfile,
  JobRecord,
} from '../db/database.js';

export async function applyByEmail(options: {
  job: JobRecord;
  resumePdfPath?: string;
  autoSubmit: boolean;
}): Promise<ApplicationLog> {
  const { job, resumePdfPath, autoSubmit } = options;
  const recipient = (job.applyEmail || '').trim();
  const targetUrl = recipient ? `mailto:${recipient}` : job.url;

  if (!recipient) {
    return addApplicationLog({
      jobId: job.id,
      targetUrl,
      status: 'failed',
      filledFields: {},
      beforeScreenshot: '',
      afterScreenshot: '',
      notes: 'No target application email address was found for this job.',
      strategy: 'email',
      stepsLog: ['Email strategy selected, but applyEmail is empty'],
    });
  }

  const settings = getAutomationSettings();
  const profile = getProfile();
  const subject =
    job.isInternational && profile.erasmusEligible
      ? `Erasmus+ Traineeship Application: ${job.title} — ${profile.fullName || 'Candidate'}`
      : `Application: ${job.title} — ${profile.fullName || 'Candidate'}`;

  const bodyText =
    job.tailoredCoverLetter ||
    `Hello,\n\nPlease find my resume attached for the ${job.title} position at ${job.company}.\n\nBest regards,\n${profile.fullName}\n${profile.email}`;

  const filledFields: Record<string, string> = {
    To: recipient,
    Subject: subject,
    Body: `${bodyText.slice(0, 200)}...`,
    Attachment: resumePdfPath ? path.basename(resumePdfPath) : 'None',
  };

  if (!autoSubmit) {
    return addApplicationLog({
      jobId: job.id,
      targetUrl,
      status: 'draft',
      filledFields,
      beforeScreenshot: '',
      afterScreenshot: '',
      notes: `Email draft prepared for ${recipient} (Dry Run).`,
      strategy: 'email',
      stepsLog: ['Prepared email draft (Dry Run, not sent)'],
    });
  }

  if (!settings.smtpHost || !settings.smtpUser || !settings.smtpPass) {
    return addApplicationLog({
      jobId: job.id,
      targetUrl,
      status: 'needs_attention',
      filledFields,
      beforeScreenshot: '',
      afterScreenshot: '',
      notes: 'SMTP credentials are required in Settings → Email & SMTP to send email applications automatically.',
      strategy: 'email',
      stepsLog: ['Paused: SMTP host/user/password not configured'],
    });
  }

  const transporter = nodemailer.createTransport({
    host: settings.smtpHost,
    port: settings.smtpPort || 587,
    secure: settings.smtpPort === 465,
    auth: {
      user: settings.smtpUser,
      pass: settings.smtpPass,
    },
  });

  const attachments =
    resumePdfPath && fs.existsSync(resumePdfPath)
      ? [{ filename: path.basename(resumePdfPath), path: resumePdfPath }]
      : [];

  await transporter.sendMail({
    from: settings.smtpUser,
    replyTo: profile.email || settings.smtpUser,
    to: recipient,
    subject,
    text: bodyText,
    attachments,
  });

  return addApplicationLog({
    jobId: job.id,
    targetUrl,
    status: 'success',
    filledFields,
    beforeScreenshot: '',
    afterScreenshot: '',
    notes: `Application email sent to ${recipient} with tailored resume attached.`,
    strategy: 'email',
    stepsLog: [`Sent SMTP email to ${recipient}`],
  });
}
