import nodemailer from 'nodemailer';
import { addNotification, getAutomationSettings } from '../db/database.js';

export async function sendAlert(options: {
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  sendEmail?: boolean;
}): Promise<void> {
  addNotification(options.type, options.title, options.message);

  if (options.sendEmail === false) return;
  const settings = getAutomationSettings();
  if (!settings.emailEnabled || !settings.smtpHost || !settings.notifyEmail) return;

  try {
    const transporter = nodemailer.createTransport({
      host: settings.smtpHost,
      port: settings.smtpPort || 587,
      secure: settings.smtpPort === 465,
      auth:
        settings.smtpUser && settings.smtpPass
          ? { user: settings.smtpUser, pass: settings.smtpPass }
          : undefined,
    });

    await transporter.sendMail({
      from: settings.smtpUser || settings.notifyEmail,
      to: settings.notifyEmail,
      subject: `[Personal AI Job Bot] ${options.title}`,
      text: options.message,
      html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:16px;">
        <h2 style="color:#0f172a;margin-bottom:8px;">${options.title}</h2>
        <p style="color:#334155;line-height:1.5;white-space:pre-line;">${options.message}</p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;" />
        <p style="font-size:12px;color:#64748b;">Sent by your TrueNAS Personal AI Job Bot</p>
      </div>`,
    });
  } catch (err) {
    console.error('Failed to send email notification:', err);
  }
}
