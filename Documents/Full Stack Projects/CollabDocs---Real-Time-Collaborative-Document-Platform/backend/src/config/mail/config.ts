import nodemailer from 'nodemailer';
import { env } from '../env.js';
import { logger } from '../../lib/logger.js';

export const transporter = nodemailer.createTransport({
  host: env.MAIL_HOST,
  port: env.MAIL_PORT,
  secure: env.MAIL_SECURE,
  auth: {
    user: env.MAIL_USER,
    pass: env.MAIL_PASS,
  },
});

export const verifyTransporter = async () => {
  if (env.NODE_ENV === 'test') return;
  
  try {
    await transporter.verify();
    logger.info('📧 Mail transporter is ready to send emails.');
  } catch (error) {
    logger.error({ err: error }, 'Failed to connect to email provider:');
  }
};
