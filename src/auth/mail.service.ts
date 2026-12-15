import { Injectable, Logger } from '@nestjs/common';
import { createTransport } from 'nodemailer';

export interface OutboundMail {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  async send(message: OutboundMail): Promise<void> {
    const host = process.env.SMTP_HOST;
    if (!host) {
      this.logger.warn(
        `Email to ${message.to} was not delivered because SMTP_HOST is unset`,
      );
      return;
    }

    const port = Number(process.env.SMTP_PORT ?? 587);
    const user = process.env.SMTP_USER;
    const transporter = createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true',
      auth: user ? { user, pass: process.env.SMTP_PASS ?? '' } : undefined,
    });

    await transporter.sendMail({
      from: process.env.EMAIL_FROM ?? 'noreply@localhost',
      to: message.to,
      subject: message.subject,
      text: message.text,
    });
  }
}
