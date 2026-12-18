import nodemailer from 'nodemailer';
import type { Config } from '../config';

export class MailError extends Error {
  constructor(public readonly code: 'SMTP_NOT_CONFIGURED' | 'RECIPIENT_NOT_ALLOWED' | 'SEND_FAILED', message: string) {
    super(message);
  }
}

export interface Mail {
  to: string[];
  subject: string;
  text: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

/** Destinatários fora dos domínios permitidos (se a instalação definiu a lista). */
export function disallowedRecipients(config: Config, to: string[]): string[] {
  const allowed = config.smtp?.allowedDomains ?? [];
  if (allowed.length === 0) return [];
  return to.filter((addr) => !allowed.includes(addr.slice(addr.lastIndexOf('@') + 1).toLowerCase()));
}

export async function sendMail(config: Config, mail: Mail): Promise<void> {
  const smtp = config.smtp;
  if (!smtp) throw new MailError('SMTP_NOT_CONFIGURED', 'O envio de e-mail não está configurado (defina GZ_SMTP_HOST)');
  const blocked = disallowedRecipients(config, mail.to);
  if (blocked.length) throw new MailError('RECIPIENT_NOT_ALLOWED', `Destinatário fora dos domínios permitidos: ${blocked.join(', ')}`);
  const transport = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass ?? '' } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 60_000,
  });
  try {
    await transport.sendMail({ from: smtp.from, to: mail.to, subject: mail.subject, text: mail.text, attachments: mail.attachments });
  } catch (e) {
    throw new MailError('SEND_FAILED', `Falha ao enviar o e-mail: ${(e as Error).message}`.slice(0, 400));
  } finally {
    transport.close();
  }
}
