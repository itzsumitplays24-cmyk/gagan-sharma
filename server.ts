import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { createServer as createViteServer } from 'vite';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const PORT = 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const SUBSCRIBERS_FILE = path.resolve(DATA_DIR, 'newsletter-subscribers.json');
const RESERVATIONS_FILE = path.resolve(DATA_DIR, 'reservations.json');
const EYE_TEST_PAYMENTS_FILE = path.resolve(DATA_DIR, 'eye-test-payments.json');

// Canonical server-side product pricing table so client cannot alter prices
const CANONICAL_PRODUCTS: Record<string, { name: string; price: number }> = {
  'elora-no-01': { name: 'ELORA NO. 01', price: 395 },
  verite: { name: 'VÉRITÉ', price: 370 },
  solenne: { name: 'SOLENNE', price: 390 },
  'monte-carlo': { name: 'MONTE CARLO', price: 365 },
  'saint-germain': { name: 'SAINT-GERMAIN', price: 350 },
  rivoli: { name: 'RIVOLI', price: 370 },
  opera: { name: 'OPÉRA', price: 360 },
  monaco: { name: 'MONACO', price: 345 },
  'celeste-optical': { name: 'CÉLESTE OPTICAL', price: 340 },
  'archiviste-optical': { name: 'ARCHIVISTE OPTICAL', price: 355 },
  'bellecour-optical': { name: 'BELLECOUR OPTICAL', price: 350 },
  capri: { name: 'CAPRI', price: 380 },
};

interface SubscriberRecord {
  email: string;
  subscribedAt: string;
}

interface ReservationRecord {
  reference: string;
  customerName: string;
  customerEmail: string;
  shippingCity: string;
  items: { productId: string; name: string; colorway: string; quantity: number; unitPrice: number }[];
  subtotal: number;
  createdAt: string;
  mode: 'boutique_reservation_demo';
}

interface EyeTestPaymentRecord {
  transactionId: string;
  amount: number;
  verifiedAt: string;
}

function isValidUpiTransactionId(rawId: string): boolean {
  const id = rawId.trim().toUpperCase();
  // Standard Indian 12-digit numeric UPI UTR/RRN or app-prefixed transaction ID
  const matchesFormat = /^(?:[1-9]\d{11}|(?:T|FT|FAMP|UPI)\d{12,20})$/.test(id);
  if (!matchesFormat) return false;

  const digitsOnly = id.replace(/\D/g, '');
  if (digitsOnly.length < 12) return false;

  // Reject single repeated digit or very low digit variety (e.g. 111111111111, 121212121212)
  const uniqueDigits = new Set(digitsOnly.split(''));
  if (uniqueDigits.size < 4) return false;

  // Reject long repeated digit runs (6+ identical digits in a row)
  if (/(\d)\1{5,}/.test(digitsOnly)) return false;

  // Reject long ascending/descending sequential runs (6+ sequential digits like 123456, 987654)
  let ascRun = 1;
  let descRun = 1;
  for (let i = 1; i < digitsOnly.length; i++) {
    const prev = Number(digitsOnly[i - 1]);
    const curr = Number(digitsOnly[i]);
    ascRun = curr === (prev + 1) % 10 ? ascRun + 1 : 1;
    descRun = prev === (curr + 1) % 10 ? descRun + 1 : 1;
    if (ascRun >= 6 || descRun >= 6) return false;
  }

  return true;
}

interface OtpChallengeRecord {
  salt: string;
  otpHashHex: string;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
}

const otpChallenges = new Map<string, OtpChallengeRecord>();
const revokedTokens = new Set<string>();

function normalizePhoneNumber(rawPhone: string): string | null {
  const cleaned = rawPhone.replace(/[\s()-]/g, '').trim();
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

function hashOtp(otp: string, salt: string): string {
  return crypto.scryptSync(otp, salt, 64).toString('hex');
}

function verifyOtpHash(otp: string, salt: string, expectedHashHex: string): boolean {
  const actual = Buffer.from(hashOtp(otp, salt), 'hex');
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function createSessionToken(phone: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: phone,
      jti: crypto.randomUUID(),
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): { sub: string; jti: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      sub?: unknown;
      jti?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.sub !== 'string' ||
      typeof parsed.jti !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now() ||
      revokedTokens.has(parsed.jti)
    ) {
      return null;
    }
    return { sub: parsed.sub, jti: parsed.jti, exp: parsed.exp };
  } catch {
    return null;
  }
}

async function sendSmsOtp(phone: string, otp: string): Promise<{ ok: boolean; error?: string; notConfigured?: boolean }> {
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_PHONE_NUMBER?.trim();
  const fast2SmsKey = process.env.FAST2SMS_API_KEY?.trim();

  if (twilioSid && twilioToken && twilioFrom) {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      twilioSid
    )}/Messages.json`;
    const body = new URLSearchParams({
      To: phone,
      From: twilioFrom,
      Body: `Your EYEFY login verification code is ${otp}. Valid for 5 minutes.`,
    });
    const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    if (!resp.ok) {
      return { ok: false, error: 'SMS carrier could not deliver the verification code. Please check your phone number.' };
    }
    return { ok: true };
  }

  if (fast2SmsKey) {
    const indianTenDigit = phone.startsWith('+91') ? phone.slice(3) : null;
    if (!indianTenDigit || !/^[6-9]\d{9}$/.test(indianTenDigit)) {
      return { ok: false, error: 'Configured SMS provider supports 10-digit Indian mobile numbers (+91).' };
    }
    const resp = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: fast2SmsKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        route: 'otp',
        variables_values: otp,
        numbers: indianTenDigit,
      }),
    });
    if (!resp.ok) {
      return { ok: false, error: 'SMS service failed to send OTP. Please try again shortly.' };
    }
    return { ok: true };
  }

  return {
    ok: false,
    notConfigured: true,
    error: 'SMS delivery is not configured yet. Add Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER) or FAST2SMS_API_KEY in Secrets to send live SMS OTPs.',
  };
}

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readJsonArray<T>(filePath: string): Promise<T[]> {
  // Path confinement check
  if (!filePath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeJsonArray<T>(filePath: string, data: T[]): Promise<void> {
  if (!filePath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  await ensureDataDir();
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', brand: 'MAISON ÉLORA' });
  });

  app.post('/api/newsletter', async (req, res) => {
    try {
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      if (!rawEmail || rawEmail.length > 254 || !EMAIL_REGEX.test(rawEmail)) {
        res.status(400).json({
          error: 'Please enter a valid email address.',
        });
        return;
      }

      const normalizedEmail = rawEmail.toLowerCase();
      const subscribers = await readJsonArray<SubscriberRecord>(SUBSCRIBERS_FILE);
      const exists = subscribers.some((sub) => sub.email === normalizedEmail);

      if (exists) {
        res.status(200).json({
          status: 'already_subscribed',
          message: 'This email is already inscribed on the Maison Élora private list.',
        });
        return;
      }

      const updated: SubscriberRecord[] = [
        ...subscribers,
        { email: normalizedEmail, subscribedAt: new Date().toISOString() },
      ];
      await writeJsonArray(SUBSCRIBERS_FILE, updated);

      res.status(201).json({
        status: 'subscribed',
        message: 'Thank you. You are now subscribed to Maison Élora private dispatches.',
      });
    } catch {
      res.status(500).json({
        error: 'Unable to save your subscription right now. Please try again shortly.',
      });
    }
  });

  app.post('/api/reservations', async (req, res) => {
    try {
      const customerName =
        typeof req.body?.customerName === 'string' ? req.body.customerName.trim() : '';
      const customerEmail =
        typeof req.body?.customerEmail === 'string' ? req.body.customerEmail.trim().toLowerCase() : '';
      const shippingCity =
        typeof req.body?.shippingCity === 'string' ? req.body.shippingCity.trim() : '';
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

      if (!customerName || customerName.length < 2 || customerName.length > 100) {
        res.status(400).json({ error: 'Please enter your full name.' });
        return;
      }
      if (!customerEmail || !EMAIL_REGEX.test(customerEmail)) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (!shippingCity || shippingCity.length < 2 || shippingCity.length > 120) {
        res.status(400).json({ error: 'Please provide your city and country for concierge dispatch.' });
        return;
      }
      if (rawItems.length === 0 || rawItems.length > 20) {
        res.status(400).json({ error: 'Your shopping bag is empty.' });
        return;
      }

      const verifiedItems: ReservationRecord['items'] = [];
      let subtotal = 0;

      for (const entry of rawItems) {
        const productId = typeof entry?.productId === 'string' ? entry.productId : '';
        const colorway =
          typeof entry?.colorway === 'string' ? entry.colorway.trim().slice(0, 60) : 'Standard';
        const qty = Number(entry?.quantity);

        const canonical = CANONICAL_PRODUCTS[productId];
        if (!canonical || !Number.isInteger(qty) || qty < 1 || qty > 10) {
          res.status(400).json({ error: 'One or more selected frames are invalid.' });
          return;
        }

        verifiedItems.push({
          productId,
          name: canonical.name,
          colorway,
          quantity: qty,
          unitPrice: canonical.price,
        });
        subtotal += canonical.price * qty;
      }

      const randomCode = Math.floor(100000 + Math.random() * 900000);
      const reservation: ReservationRecord = {
        reference: `ME-${randomCode}`,
        customerName,
        customerEmail,
        shippingCity,
        items: verifiedItems,
        subtotal,
        createdAt: new Date().toISOString(),
        mode: 'boutique_reservation_demo',
      };

      const existing = await readJsonArray<ReservationRecord>(RESERVATIONS_FILE);
      await writeJsonArray(RESERVATIONS_FILE, [reservation, ...existing].slice(0, 100));

      res.status(201).json({
        status: 'reserved',
        reservation,
      });
    } catch {
      res.status(500).json({
        error: 'Unable to record your boutique reservation. Please try again.',
      });
    }
  });

  app.post('/api/eye-test/verify-payment', async (req, res) => {
    try {
      const rawId =
        typeof req.body?.transactionId === 'string'
          ? req.body.transactionId.trim().toUpperCase()
          : '';

      if (!rawId || !isValidUpiTransactionId(rawId)) {
        res.status(400).json({
          error: 'Invalid ID. Please enter a valid UPI Transaction ID / 12-digit UTR.',
        });
        return;
      }

      const existingPayments = await readJsonArray<EyeTestPaymentRecord>(EYE_TEST_PAYMENTS_FILE);
      if (existingPayments.some((entry) => entry.transactionId === rawId)) {
        res.status(400).json({
          error: 'Invalid ID. This Transaction ID has already been used.',
        });
        return;
      }

      const record: EyeTestPaymentRecord = {
        transactionId: rawId,
        amount: 29,
        verifiedAt: new Date().toISOString(),
      };

      await writeJsonArray(EYE_TEST_PAYMENTS_FILE, [record, ...existingPayments].slice(0, 500));

      res.status(200).json({
        status: 'verified',
        amount: 29,
      });
    } catch {
      res.status(500).json({
        error: 'Unable to verify payment ID right now. Please try again.',
      });
    }
  });

  app.post('/api/auth/send-otp', async (req, res) => {
    try {
      const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
      const phone = normalizePhoneNumber(rawPhone);
      if (!phone) {
        res.status(400).json({
          error: 'Please enter a valid mobile number (e.g. 10-digit number or +country code).',
        });
        return;
      }

      const existing = otpChallenges.get(phone);
      const now = Date.now();
      if (existing && now - existing.lastSentAt < OTP_COOLDOWN_MS) {
        const waitSec = Math.ceil((OTP_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
        res.status(429).json({
          error: `Please wait ${waitSec}s before requesting another OTP.`,
        });
        return;
      }

      const otp = crypto.randomInt(100000, 1000000).toString();
      const smsResult = await sendSmsOtp(phone, otp);
      if (!smsResult.ok) {
        res.status(smsResult.notConfigured ? 503 : 502).json({
          error: smsResult.error || 'Failed to send OTP.',
        });
        return;
      }

      const salt = crypto.randomBytes(16).toString('hex');
      otpChallenges.set(phone, {
        salt,
        otpHashHex: hashOtp(otp, salt),
        expiresAt: now + OTP_TTL_MS,
        lastSentAt: now,
        attempts: 0,
      });

      res.status(200).json({
        status: 'sent',
        phone,
      });
    } catch {
      res.status(500).json({ error: 'Unable to send OTP right now. Please try again.' });
    }
  });

  app.post('/api/auth/verify-otp', (req, res) => {
    const rawPhone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    const rawOtp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const phone = normalizePhoneNumber(rawPhone);

    if (!phone || !/^\d{6}$/.test(rawOtp)) {
      res.status(400).json({ error: 'Please enter a valid phone number and 6-digit OTP.' });
      return;
    }

    const challenge = otpChallenges.get(phone);
    if (!challenge) {
      res.status(400).json({ error: 'No active OTP found for this number. Please request a new OTP.' });
      return;
    }

    if (Date.now() > challenge.expiresAt) {
      otpChallenges.delete(phone);
      res.status(400).json({ error: 'This OTP has expired. Please request a new code.' });
      return;
    }

    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      otpChallenges.delete(phone);
      res.status(429).json({ error: 'Too many invalid attempts. Please request a fresh OTP.' });
      return;
    }

    if (!verifyOtpHash(rawOtp, challenge.salt, challenge.otpHashHex)) {
      challenge.attempts += 1;
      res.status(401).json({ error: 'Incorrect OTP. Please check the code sent to your number.' });
      return;
    }

    otpChallenges.delete(phone);
    const token = createSessionToken(phone);
    res.status(200).json({
      status: 'authenticated',
      phone,
      token,
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const session = token ? verifySessionToken(token) : null;
    if (!session) {
      res.status(401).json({ error: 'Not signed in.' });
      return;
    }
    res.status(200).json({ phone: session.sub });
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const session = token ? verifySessionToken(token) : null;
    if (session) {
      revokedTokens.add(session.jti);
    }
    res.status(200).json({ status: 'logged_out' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MAISON ÉLORA server running on http://localhost:${PORT}`);
  });
}

startServer();
