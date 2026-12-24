import { createHash, createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import dns from 'node:dns';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoClient, ServerApiVersion } from 'mongodb';
import nodemailer from 'nodemailer';
import { verifyTurnstileToken } from './turnstile.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { getNmbTrackerPayload } from './nmb-tracker.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPaths = [
  // Keep payment-specific overrides highest priority when present.
  join(__dirname, '..', 'Server_payment', '.env.local'),
  join(__dirname, '..', 'Server_payment', '.env'),
  join(__dirname, '.env.local'),
  join(__dirname, '.env'),
  join(__dirname, '..', '.env.local'),
  join(__dirname, '..', '.env'),
];

loadEnvFiles(envPaths);
ensureUsableDnsResolvers();

let dataDir = normalizeDataDir(process.env.CMS_DATA_DIR);
let paymentsFile;
let careerOpeningsFile;
let careerApplicationsFile;
let careersSettingsFile;
let blogPostsFile;
let blogCommentsFile;
let newsletterStoreFile;

setDataStorePaths(dataDir);

const PORT = Number(process.env.PORT || 5001);
const DEFAULT_ALLOWED_ORIGINS = [
  'https://www.atisunya.co',
  'https://atisunya.co',
  'https://aspl.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];
const FRONTEND_URL = process.env.FRONTEND_URL || '';
const ALLOWED_ORIGINS = [
  ...FRONTEND_URL.split(','),
  ...DEFAULT_ALLOWED_ORIGINS,
]
  .map((origin) => origin.trim())
  .filter(Boolean)
  .filter((origin, index, origins) => origins.indexOf(origin) === index);

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';
const RAZORPAY_CAPTURE_AUTHORIZED_PAYMENTS = parseBoolean(
  process.env.RAZORPAY_CAPTURE_AUTHORIZED_PAYMENTS,
  true
);

const PAYMENT_BRAND_NAME = (process.env.PAYMENT_BRAND_NAME || 'AtiSunya').trim();
const PAYMENT_BRAND_DESCRIPTION = (
  process.env.PAYMENT_BRAND_DESCRIPTION ||
  'Secure Payment'
).trim();
const PAYMENT_DEFAULT_COURSE = (
  process.env.PAYMENT_DEFAULT_COURSE ||
  ''
).trim();
const PAYMENT_DEFAULT_AMOUNT = Number.parseInt(process.env.PAYMENT_DEFAULT_AMOUNT || '', 10) || 0;
const PAYMENT_THEME_COLOR = (process.env.PAYMENT_THEME_COLOR || '#0f52ba').trim();
const PAYMENT_LOGO_URL = (process.env.PAYMENT_LOGO_URL || '').trim();
const PAYMENT_SUPPORT_EMAIL = (
  process.env.PAYMENT_SUPPORT_EMAIL ||
  process.env.CONTACT_TO_EMAIL ||
  'info@atisunya.co'
).trim();
const PAYMENT_SUPPORT_PHONE = (process.env.PAYMENT_SUPPORT_PHONE || '+91-80-8181-0673').trim();
const PAYMENT_SUPPORT_URL = (process.env.PAYMENT_SUPPORT_URL || '').trim();
const PAYMENT_COMPANY_PAN = (process.env.PAYMENT_COMPANY_PAN || '').trim().toUpperCase();
const PAYMENT_COMPANY_GSTIN = (process.env.PAYMENT_COMPANY_GSTIN || '').trim().toUpperCase();
const PAYMENT_UPI_ID = (process.env.PAYMENT_UPI_ID || '').trim();
const PAYMENT_UPI_QR_IMAGE_URL = (process.env.PAYMENT_UPI_QR_IMAGE_URL || '').trim();
const PAYMENT_UPI_INTENT_URL = (process.env.PAYMENT_UPI_INTENT_URL || '').trim();
const PAYMENT_BANK_ACCOUNT_NAME = (process.env.PAYMENT_BANK_ACCOUNT_NAME || '').trim();
const PAYMENT_BANK_ACCOUNT_NUMBER = (process.env.PAYMENT_BANK_ACCOUNT_NUMBER || '').trim();
const PAYMENT_BANK_IFSC = (process.env.PAYMENT_BANK_IFSC || '').trim().toUpperCase();
const PAYMENT_BANK_NAME = (process.env.PAYMENT_BANK_NAME || '').trim();
const PAYMENT_BANK_BRANCH = (process.env.PAYMENT_BANK_BRANCH || '').trim();
const PAYMENT_BANK_ACCOUNT_TYPE = (process.env.PAYMENT_BANK_ACCOUNT_TYPE || '').trim();
const PAYMENT_BANK_MICR = (process.env.PAYMENT_BANK_MICR || '').trim();
const PAYMENT_BANK_SWIFT_CODE = (process.env.PAYMENT_BANK_SWIFT_CODE || '').trim().toUpperCase();

const CONTACT_TO_EMAIL = (process.env.CONTACT_TO_EMAIL || 'info@atisunya.co').trim();
const TURNSTILE_SECRET_KEY = (process.env.TURNSTILE_SECRET_KEY || '').trim();
const MCT_ENROLLMENT_TO_EMAILS = parseCsvList(
  process.env.MCT_ENROLLMENT_TO_EMAILS,
  ['info@atisunya.co', 'sangeeta@atisunya.co']
);
const MCT_TRAINER_REGISTRATION_TO_EMAILS = parseCsvList(
  process.env.MCT_TRAINER_REGISTRATION_TO_EMAILS,
  ['sangeeta@atisunya.co']
);
const MCT_TRAINER_REGISTRATION_CC_EMAILS = parseCsvList(
  process.env.MCT_TRAINER_REGISTRATION_CC_EMAILS,
  ['info@atisunya.co']
);
const CONTACT_FROM_EMAIL = (
  process.env.CONTACT_FROM_EMAIL ||
  process.env.GRAPH_FROM_EMAIL ||
  process.env.SMTP_USER ||
  CONTACT_TO_EMAIL
).trim();
const HR_TO_EMAIL = (process.env.HR_TO_EMAIL || CONTACT_TO_EMAIL).trim();
const NEWSLETTER_TO_EMAIL = (process.env.NEWSLETTER_TO_EMAIL || CONTACT_TO_EMAIL).trim();
const PUBLIC_SITE_URL = normalizeSiteUrl(
  process.env.PUBLIC_SITE_URL || parseCsvList(FRONTEND_URL)[0] || 'https://www.atisunya.co'
);
const TURNSTILE_EXPECTED_HOSTNAMES = new Set(
  [...ALLOWED_ORIGINS, PUBLIC_SITE_URL]
    .map((origin) => {
      try {
        return new URL(origin).hostname.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean)
);
const RSS_SITE_URL = 'https://www.atisunya.co';
const COMPANY_LINKEDIN_URL = (
  process.env.COMPANY_LINKEDIN_URL ||
  'https://www.linkedin.com/company/atisunyaprivatelimited'
).trim();
const CAREERS_PROFILE_FORM_URL = (
  process.env.CAREERS_PROFILE_FORM_URL ||
  'https://forms.cloud.microsoft/Pages/ResponsePage.aspx?id=Rh-hd3XzWEqmULcIm1eU6-nRGDWOEM1CkA-YebMXfntUOUtUQkZTNzlWSlhITjFCT1lKQVRYU0pNUS4u'
).trim();
const COMPANY_LOGO_URL = (
  process.env.COMPANY_LOGO_URL ||
  process.env.PAYMENT_LOGO_URL ||
  'https://www.atisunya.co/assets/img/logo/AtiSunyaLogo.png'
).trim();
const CAREERS_ADMIN_TOKEN = (
  process.env.CAREERS_ADMIN_TOKEN || 'change-me-careers-admin-token'
).trim();
const BLOG_ADMIN_TOKEN = (
  process.env.BLOG_ADMIN_TOKEN || 'change-me-blog-admin-token'
).trim();
const MONGODB_URI = (process.env.MONGODB_URI || process.env.MONGO_URI || '').trim();
const MONGODB_DB_NAME = (process.env.MONGODB_DB_NAME || 'aspl').trim();
const MONGODB_REQUIRE_CONNECTION = parseBoolean(
  process.env.MONGODB_REQUIRE_CONNECTION,
  Boolean(MONGODB_URI)
);
const MONGODB_IMPORT_JSON_ON_EMPTY = parseBoolean(
  process.env.MONGODB_IMPORT_JSON_ON_EMPTY,
  false
);
const CLOUDINARY_CLOUD_NAME = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const CLOUDINARY_API_KEY = (process.env.CLOUDINARY_API_KEY || '').trim();
const CLOUDINARY_API_SECRET = process.env.CLOUDINARY_API_SECRET || '';
const CLOUDINARY_FOLDER = (process.env.CLOUDINARY_FOLDER || 'aspl/blog').trim();

const SMTP_HOST = (process.env.SMTP_HOST || '').trim();
const SMTP_PORT = Number.parseInt(process.env.SMTP_PORT || '', 10) || 587;
const SMTP_SECURE = parseBoolean(process.env.SMTP_SECURE, SMTP_PORT === 465);
const SMTP_USER = (process.env.SMTP_USER || '').trim();
const SMTP_PASS = process.env.SMTP_PASS || '';
const GRAPH_FROM_EMAIL = (process.env.GRAPH_FROM_EMAIL || CONTACT_FROM_EMAIL).trim();
const GRAPH_TENANT_ID = (process.env.GRAPH_TENANT_ID || '').trim();
const GRAPH_CLIENT_ID = (process.env.GRAPH_CLIENT_ID || '').trim();
const GRAPH_CLIENT_SECRET = process.env.GRAPH_CLIENT_SECRET || '';

const DEFAULT_SUPPORTED_CURRENCIES = [
  'INR',
  'USD',
  'AUD',
  'EUR',
  'GBP',
  'AED',
];

const supportedCurrencies = new Set(
  parseCsvList(process.env.PAYMENT_SUPPORTED_CURRENCIES, DEFAULT_SUPPORTED_CURRENCIES).map((currency) =>
    currency.toUpperCase()
  )
);
const supportedPaymentMethods = new Set(['card', 'upi', 'netbanking']);
const EXCHANGE_RATE_API_BASE_URL = (
  process.env.EXCHANGE_RATE_API_BASE_URL || 'https://api.frankfurter.dev/v1'
)
  .trim()
  .replace(/\/+$/, '');
const EXCHANGE_RATE_CACHE_TTL_MS =
  Number.parseInt(process.env.EXCHANGE_RATE_CACHE_TTL_MS || '', 10) || 1000 * 60 * 60;

const DEFAULT_CAREERS_SETTINGS = {
  careersPageTitle: 'Careers',
  careersPageSubtitle: 'Build your future with ASPL',
  generalCtaTitle: 'Send Us Your Resume',
  generalCtaDescription:
    'Share your profile with us and tell us what kind of role you are looking for. If a matching opportunity opens up, our team will get in touch.',
  notificationEmail: HR_TO_EMAIL,
};

let contactTransporter = null;
let contactTransporterVerified = false;
let mongoClient = null;
let mongoDb = null;
let mongoConnectionPromise = null;
const hydratedMongoCollections = new Set();
const exchangeRateCache = new Map();

ensureDataStore();

const server = BunLikeServe({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === 'OPTIONS') {
      return withCors(req, new Response(null, { status: 204 }));
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return json(
        200,
        {
          ok: true,
          service: 'aspl-razorpay-backend',
          timestamp: new Date().toISOString(),
        },
        req
      );
    }

    if (req.method === 'GET' && url.pathname === '/api/nmb-tracker') {
      return handleNmbTrackerRequest(req, url);
    }

    if (req.method === 'GET' && url.pathname === '/feed.xml') {
      return handleRssFeedRequest(req);
    }

    if (req.method === 'POST' && url.pathname === '/api/contact') {
      return handleContactForm(req);
    }

    if (req.method === 'POST' && url.pathname === '/api/mct-enrollment') {
      return handleMctEnrollment(req);
    }

    if (req.method === 'POST' && url.pathname === '/api/mct-trainer-registration') {
      return handleMctTrainerRegistration(req);
    }

    if (req.method === 'POST' && url.pathname === '/api/careers') {
      return handleCareerApplication(req);
    }

    if (req.method === 'GET' && url.pathname === '/api/careers/openings') {
      return handleCareerOpeningsRequest(req);
    }

    if (req.method === 'GET' && url.pathname === '/api/blog/posts') {
      return handleBlogPostsRequest(req);
    }

    if (url.pathname.startsWith('/api/blog/posts/') && url.pathname.endsWith('/comments')) {
      const slug = decodeURIComponent(
        url.pathname.replace('/api/blog/posts/', '').replace(/\/comments$/, '')
      );

      if (req.method === 'GET') {
        return handleBlogCommentsList(req, slug);
      }

      if (req.method === 'POST') {
        return handleBlogCommentCreate(req, slug);
      }
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/blog/posts/')) {
      const slug = decodeURIComponent(url.pathname.replace('/api/blog/posts/', ''));
      return handleBlogPostDetailsRequest(req, slug);
    }

    if (url.pathname === '/api/admin/blog/posts') {
      if (req.method === 'GET') {
        return handleAdminBlogPostsList(req);
      }

      if (req.method === 'POST') {
        return handleAdminBlogPostCreate(req);
      }
    }

    if (url.pathname === '/api/admin/blog/upload-image' && req.method === 'POST') {
      return handleAdminBlogImageUpload(req);
    }

    if (url.pathname.startsWith('/api/admin/blog/posts/')) {
      const postId = decodeURIComponent(url.pathname.replace('/api/admin/blog/posts/', ''));

      if (req.method === 'PATCH' || req.method === 'PUT') {
        return handleAdminBlogPostUpdate(req, postId);
      }

      if (req.method === 'DELETE') {
        return handleAdminBlogPostDelete(req, postId);
      }
    }

    if (url.pathname === '/api/admin/careers/openings') {
      if (req.method === 'GET') {
        return handleAdminCareerOpeningsList(req);
      }

      if (req.method === 'POST') {
        return handleAdminCareerOpeningCreate(req);
      }
    }

    if (url.pathname.startsWith('/api/admin/careers/openings/')) {
      const openingId = decodeURIComponent(
        url.pathname.replace('/api/admin/careers/openings/', '')
      );

      if (req.method === 'PATCH' || req.method === 'PUT') {
        return handleAdminCareerOpeningUpdate(req, openingId);
      }

      if (req.method === 'DELETE') {
        return handleAdminCareerOpeningDelete(req, openingId);
      }
    }

    if (url.pathname === '/api/admin/careers/applications') {
      if (req.method === 'GET') {
        return handleAdminCareerApplicationsList(req);
      }
    }

    if (url.pathname.startsWith('/api/admin/careers/applications/')) {
      const applicationId = decodeURIComponent(
        url.pathname.replace('/api/admin/careers/applications/', '')
      );

      if (req.method === 'PATCH' || req.method === 'PUT') {
        return handleAdminCareerApplicationUpdate(req, applicationId);
      }
    }

    if (url.pathname === '/api/admin/careers/settings') {
      if (req.method === 'GET') {
        return handleAdminCareersSettingsGet(req);
      }

      if (req.method === 'PATCH' || req.method === 'PUT') {
        return handleAdminCareersSettingsUpdate(req);
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/newsletter/subscribe') {
      return handleNewsletterSubscribe(req);
    }

    if (req.method === 'GET' && url.pathname === '/api/razorpay/config') {
      return handlePublicPaymentConfig(req);
    }

    if (req.method === 'GET' && url.pathname === '/api/razorpay/exchange-rates') {
      return handleExchangeRates(req);
    }

    if (req.method === 'POST' && url.pathname === '/api/razorpay/order') {
      return handleCreateOrder(req);
    }

    if (req.method === 'POST' && url.pathname === '/api/razorpay/verify') {
      return handleVerifyPayment(req);
    }

    if (req.method === 'POST' && url.pathname === '/api/razorpay/webhook') {
      return handleWebhook(req);
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/razorpay/payment/')) {
      const paymentId = url.pathname.split('/').pop();
      return handlePaymentLookup(paymentId, req);
    }

    return json(404, { error: 'Not found' }, req);
  },
});

server.start();

function BunLikeServe({ port, fetch }) {
  return {
    start() {
      import('node:http').then(({ createServer }) => {
        const httpServer = createServer(async (req, res) => {
          const chunks = [];

          req.on('data', (chunk) => chunks.push(chunk));
          req.on('end', async () => {
            const bodyBuffer = Buffer.concat(chunks);
            const request = new Request(`http://${req.headers.host}${req.url}`, {
              method: req.method,
              headers: req.headers,
              body:
                req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS'
                  ? undefined
                  : bodyBuffer,
            });

            request.rawBody = bodyBuffer;

            let response;

            try {
              response = await fetch(request);
            } catch (error) {
              console.error('Unhandled backend error:', error);
              response = json(
                500,
                {
                  error: 'Server error while processing the request.',
                },
                request
              );
            }

            res.statusCode = response.status;
            response.headers.forEach((value, key) => {
              res.setHeader(key, value);
            });

            const responseBuffer = Buffer.from(await response.arrayBuffer());
            res.end(responseBuffer);
          });
        });

        httpServer.listen(port, async () => {
          console.log(`ASPL backend listening on http://localhost:${port}`);

          try {
            await ensureMongoIndexes();

            if (isGraphEmailConfigured()) {
              console.log('Microsoft Graph mail provider is configured.');
            } else if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
              const transporter = getContactTransporter();
              await verifyContactTransporter(transporter);
            } else {
              console.warn(
                'Email sending is not configured yet. Add Microsoft Graph or SMTP settings.'
              );
            }
          } catch (error) {
            console.error('Email startup verification failed:', error);
          }
        });
      });
    },
  };
}

function handlePublicPaymentConfig(req) {
  return json(
    200,
    {
      keyId: RAZORPAY_KEY_ID,
      isConfigured: Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET),
      missingConfiguration: getMissingPaymentConfiguration(),
      merchantName: PAYMENT_BRAND_NAME,
      merchantDescription: PAYMENT_BRAND_DESCRIPTION,
      defaultCourse: PAYMENT_DEFAULT_COURSE,
      defaultAmount: PAYMENT_DEFAULT_AMOUNT,
      defaultCurrency: [...supportedCurrencies][0] || 'INR',
      supportedCurrencies: [...supportedCurrencies],
      supportedMethods: [...supportedPaymentMethods],
      themeColor: PAYMENT_THEME_COLOR,
      logoUrl: PAYMENT_LOGO_URL,
      supportEmail: PAYMENT_SUPPORT_EMAIL,
      supportPhone: PAYMENT_SUPPORT_PHONE,
      supportUrl: PAYMENT_SUPPORT_URL,
      companyPan: PAYMENT_COMPANY_PAN,
      companyGstin: PAYMENT_COMPANY_GSTIN,
      upiDetails:
        PAYMENT_UPI_ID || PAYMENT_UPI_QR_IMAGE_URL || PAYMENT_UPI_INTENT_URL
          ? {
              id: PAYMENT_UPI_ID,
              qrImageUrl: PAYMENT_UPI_QR_IMAGE_URL,
              intentUrl: PAYMENT_UPI_INTENT_URL,
            }
          : null,
      bankDetails:
        PAYMENT_BANK_ACCOUNT_NAME ||
        PAYMENT_BANK_ACCOUNT_NUMBER ||
        PAYMENT_BANK_IFSC ||
        PAYMENT_BANK_NAME ||
        PAYMENT_BANK_BRANCH ||
        PAYMENT_BANK_ACCOUNT_TYPE ||
        PAYMENT_BANK_MICR ||
        PAYMENT_BANK_SWIFT_CODE
          ? {
              accountName: PAYMENT_BANK_ACCOUNT_NAME,
              accountNumber: PAYMENT_BANK_ACCOUNT_NUMBER,
              ifsc: PAYMENT_BANK_IFSC,
              bankName: PAYMENT_BANK_NAME,
              branch: PAYMENT_BANK_BRANCH,
              accountType: PAYMENT_BANK_ACCOUNT_TYPE,
              micr: PAYMENT_BANK_MICR,
              swiftCode: PAYMENT_BANK_SWIFT_CODE,
            }
          : null,
    },
    req
  );
}

function getMissingPaymentConfiguration() {
  const missing = [];

  if (!RAZORPAY_KEY_ID) {
    missing.push('RAZORPAY_KEY_ID');
  }

  if (!RAZORPAY_KEY_SECRET) {
    missing.push('RAZORPAY_KEY_SECRET');
  }

  return missing;
}

async function handleExchangeRates(req) {
  const url = new URL(req.url);
  const requestedBase = normalizeString(url.searchParams.get('base')).toUpperCase() || 'INR';
  const requestedQuotes = parseCsvList(url.searchParams.get('quotes'))
    .map((currency) => currency.toUpperCase())
    .filter(Boolean);

  if (!supportedCurrencies.has(requestedBase)) {
    return json(400, { error: 'Unsupported base currency.' }, req);
  }

  const quotes = Array.from(
    new Set(
      (requestedQuotes.length ? requestedQuotes : [...supportedCurrencies])
        .map((currency) => currency.toUpperCase())
        .filter((currency) => currency !== requestedBase && supportedCurrencies.has(currency))
    )
  );

  if (!quotes.length) {
    return json(
      200,
      {
        base: requestedBase,
        date: new Date().toISOString().slice(0, 10),
        rates: {},
        source: 'Frankfurter reference rates',
        stale: false,
      },
      req
    );
  }

  try {
    const snapshot = await fetchExchangeRates({
      base: requestedBase,
      quotes,
    });

    return json(200, snapshot, req);
  } catch (error) {
    return json(
      502,
      {
        error: error instanceof Error ? error.message : 'Unable to load exchange rates.',
      },
      req
    );
  }
}

async function handleCreateOrder(req) {
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    return json(500, { error: 'Missing Razorpay server credentials.' }, req);
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateCreateOrderPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const payload = validation.data;
  const receipt = `aspl_${Date.now()}_${randomUUID().slice(0, 8)}`;

  const razorpayResponse = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(
        `${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`
      ).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: payload.amount,
      currency: payload.currency,
      receipt,
      notes: {
        course: payload.course,
        fullName: payload.customer.fullName,
        email: payload.customer.email,
        phone: payload.customer.phone,
        paymentMethod: payload.customer.paymentMethod,
        address:
          [
            payload.customer.addressLine1,
            payload.customer.addressLine2,
            payload.customer.state,
            payload.customer.pincode,
          ]
            .filter(Boolean)
            .join(', ') || 'NA',
        region: payload.customer.state || 'NA',
        postalCode: payload.customer.pincode || 'NA',
        pan: payload.customer.pan || 'NA',
        gstn: payload.customer.gstn || 'NA',
      },
    }),
  });

  if (!razorpayResponse.ok) {
    const errorBody = await razorpayResponse.text();
    return json(
      502,
      {
        error: 'Failed to create Razorpay order.',
        details: errorBody,
      },
      req
    );
  }

  const razorpayOrder = await razorpayResponse.json();

  await upsertPaymentRecord({
    orderId: razorpayOrder.id,
    receipt,
    status: 'created',
    course: payload.course,
    amount: payload.amount,
    currency: payload.currency,
    customer: payload.customer,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  return json(
    200,
    {
      id: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      receipt,
      merchantName: PAYMENT_BRAND_NAME,
      merchantDescription: PAYMENT_BRAND_DESCRIPTION,
    },
    req
  );
}

async function handleContactForm(req) {
  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const captcha = await verifyTurnstileToken({
    token: body.data?.turnstileToken,
    secretKey: TURNSTILE_SECRET_KEY,
    expectedHostnames: TURNSTILE_EXPECTED_HOSTNAMES,
    allowTestHostname: ['development', 'test'].includes(process.env.NODE_ENV),
  });

  if (!captcha.ok) {
    if (captcha.reason === 'missing-token') {
      return json(400, { error: 'Please complete the CAPTCHA before submitting.' }, req);
    }

    if (captcha.reason === 'unavailable') {
      return json(
        503,
        { error: 'Unable to verify CAPTCHA right now. Please try again.' },
        req
      );
    }

    return json(
      400,
      { error: 'CAPTCHA verification failed or expired. Please complete it again.' },
      req
    );
  }

  const validation = validateContactPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const contactRecord = await persistContactSubmission(validation.data);

  try {
    await sendContactEmail(validation.data);
    await updateContactSubmissionStatus(contactRecord.id, 'email_sent');
    return json(200, { ok: true, message: 'Message sent successfully.' }, req);
  } catch (error) {
    console.error('Contact email delivery failed:', error);
    await updateContactSubmissionStatus(
      contactRecord.id,
      'email_failed',
      error instanceof Error ? error.message : 'Unknown email delivery error.'
    );

    const message = isContactEmailConfigError(error)
      ? error.message
      : error?.message || 'Unable to send your message right now.';

    return json(
      isContactEmailConfigError(error) ? 500 : 502,
      { error: message },
      req
    );
  }
}

async function handleMctEnrollment(req) {
  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateMctEnrollmentPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  try {
    await sendMctEnrollmentEmail(validation.data);
    return json(
      200,
      {
        ok: true,
        message:
          'Enrollment request submitted successfully. Our team will contact you soon.',
      },
      req
    );
  } catch (error) {
    console.error('MCT enrollment email delivery failed:', error);

    const message = isContactEmailConfigError(error)
      ? error.message
      : error?.message || 'Unable to submit your enrollment request right now.';

    return json(
      isContactEmailConfigError(error) ? 500 : 502,
      { error: message },
      req
    );
  }
}

async function handleMctTrainerRegistration(req) {
  const body = await safeFormData(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid form submission.' }, req);
  }

  const validation = await validateMctTrainerRegistrationPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  try {
    await sendMctTrainerRegistrationEmail(validation.data);
    await sendMctTrainerWelcomeEmail(validation.data);
    return json(
      200,
      {
        ok: true,
        message: 'Registration submitted successfully.',
      },
      req
    );
  } catch (error) {
    console.error('MCT trainer registration email delivery failed:', error);

    const message = isContactEmailConfigError(error)
      ? error.message
      : error?.message || 'Unable to submit your registration right now.';

    return json(
      isContactEmailConfigError(error) ? 500 : 502,
      { error: message },
      req
    );
  }
}

async function handleVerifyPayment(req) {
  if (!RAZORPAY_KEY_SECRET) {
    return json(500, { error: 'Missing Razorpay key secret.' }, req);
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body.data ?? {};
  const orderRecord = await findPaymentRecord({
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
  });

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return json(400, { error: 'Missing payment verification fields.' }, req);
  }

  const orderIdForVerification = orderRecord?.orderId || razorpay_order_id;
  const generatedSignature = createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${orderIdForVerification}|${razorpay_payment_id}`)
    .digest('hex');

  const verified = safeEqual(generatedSignature, razorpay_signature);

  if (!verified) {
    await upsertPaymentRecord({
      orderId: orderIdForVerification,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      status: 'verification_failed',
      verifiedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    return json(400, { verified: false, error: 'Invalid Razorpay signature.' }, req);
  }

  let paymentDetails = await fetchRazorpayPayment(razorpay_payment_id);

  if (
    RAZORPAY_CAPTURE_AUTHORIZED_PAYMENTS &&
    paymentDetails?.status === 'authorized' &&
    Number.isInteger(paymentDetails.amount) &&
    typeof paymentDetails.currency === 'string'
  ) {
    const capturedPayment = await captureRazorpayPayment({
      paymentId: razorpay_payment_id,
      amount: paymentDetails.amount,
      currency: paymentDetails.currency,
    });

    if (capturedPayment) {
      paymentDetails = capturedPayment;
    }
  }

  await upsertPaymentRecord({
    orderId: orderIdForVerification,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
    status: paymentDetails?.status || 'paid',
    paymentDetails,
    verifiedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  return json(
    200,
    {
      verified: true,
      payment: buildPublicPaymentSummary(paymentDetails, {
        id: razorpay_payment_id,
        orderId: orderIdForVerification,
        status: paymentDetails?.status || 'paid',
      }),
      order: {
        id: orderIdForVerification,
        receipt: orderRecord?.receipt || null,
        course: orderRecord?.course || null,
      },
    },
    req
  );
}

async function handleWebhook(req) {
  if (!RAZORPAY_WEBHOOK_SECRET) {
    return json(500, { error: 'Missing Razorpay webhook secret.' }, req);
  }

  const signature = req.headers.get('x-razorpay-signature');
  const rawBody = req.rawBody;

  if (!signature || !rawBody) {
    return json(400, { error: 'Missing webhook signature or body.' }, req);
  }

  const expectedSignature = createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');

  if (!safeEqual(expectedSignature, signature)) {
    return json(400, { error: 'Invalid webhook signature.' }, req);
  }

  const payload = JSON.parse(rawBody.toString('utf8'));
  const event = payload.event;
  const paymentEntity = payload.payload?.payment?.entity;
  const orderEntity = payload.payload?.order?.entity;

  await upsertPaymentRecord({
    orderId: orderEntity?.id || paymentEntity?.order_id,
    paymentId: paymentEntity?.id,
    status: paymentEntity?.status || event || 'webhook_received',
    webhookEvent: event,
    webhookPayload: payload,
    updatedAt: new Date().toISOString(),
  });

  return json(200, { ok: true }, req);
}

async function handlePaymentLookup(paymentId, req) {
  if (!paymentId) {
    return json(400, { error: 'Missing payment id.' }, req);
  }

  const payment = await fetchRazorpayPayment(paymentId);

  if (!payment) {
    return json(404, { error: 'Payment not found.' }, req);
  }

  return json(200, { payment: buildPublicPaymentSummary(payment) }, req);
}

async function fetchRazorpayPayment(paymentId) {
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    return null;
  }

  const response = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
    headers: {
      Authorization: `Basic ${Buffer.from(
        `${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`
      ).toString('base64')}`,
    },
  });

  if (!response.ok) {
    return null;
  }

  return response.json();
}

async function captureRazorpayPayment({ paymentId, amount, currency }) {
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    return null;
  }

  const response = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}/capture`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(
        `${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`
      ).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount,
      currency,
    }),
  });

  if (!response.ok) {
    console.warn(`Unable to capture payment ${paymentId}.`, await response.text());
    return null;
  }

  return response.json();
}

async function fetchExchangeRates({ base, quotes }) {
  const cacheKey = `${base}:${quotes.join(',')}`;
  const cached = exchangeRateCache.get(cacheKey);
  const now = Date.now();

  if (cached && now - cached.cachedAt < EXCHANGE_RATE_CACHE_TTL_MS) {
    return cached.payload;
  }

  const searchParams = new URLSearchParams({
    base,
    symbols: quotes.join(','),
  });
  const response = await fetch(`${EXCHANGE_RATE_API_BASE_URL}/latest?${searchParams.toString()}`);

  if (!response.ok) {
    if (cached) {
      return {
        ...cached.payload,
        stale: true,
      };
    }

    throw new Error(`Exchange rate service returned ${response.status}.`);
  }

  const payload = await response.json();
  const rates =
    payload && typeof payload === 'object' && payload.rates && typeof payload.rates === 'object'
      ? payload.rates
      : null;

  if (!rates) {
    throw new Error('Exchange rate response was invalid.');
  }

  const snapshot = {
    base,
    date: typeof payload.date === 'string' ? payload.date : new Date().toISOString().slice(0, 10),
    rates,
    source: 'Frankfurter reference rates',
    stale: false,
  };

  exchangeRateCache.set(cacheKey, {
    cachedAt: now,
    payload: snapshot,
  });

  return snapshot;
}

async function sendContactEmail(contact) {
  const submittedAt = new Date().toISOString();

  await sendNotificationEmail({
    from: {
      name: 'AtiSunya Website',
      address: CONTACT_FROM_EMAIL,
    },
    to: CONTACT_TO_EMAIL,
    replyTo: {
      name: sanitizeEmailHeaderValue(contact.fullName),
      address: contact.email,
    },
    subject: `New contact request from ${sanitizeEmailHeaderValue(contact.fullName)}`,
    text: buildContactEmailText(contact, submittedAt),
    html: buildContactEmailHtml(contact, submittedAt),
  });
}

async function sendMctEnrollmentEmail(enrollment) {
  const submittedAt = new Date().toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  await sendNotificationEmail({
    from: {
      name: 'AtiSunya MCT Enrollment',
      address: CONTACT_FROM_EMAIL,
    },
    to: MCT_ENROLLMENT_TO_EMAILS,
    replyTo: {
      name: sanitizeEmailHeaderValue(enrollment.fullName),
      address: enrollment.email,
    },
    subject: `MCT enrollment request from ${sanitizeEmailHeaderValue(
      enrollment.fullName
    )}`,
    text: buildMctEnrollmentEmailText(enrollment, submittedAt),
    html: buildMctEnrollmentEmailHtml(enrollment, submittedAt),
  });
}

async function sendMctTrainerRegistrationEmail(registration) {
  const submittedAt = new Date().toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  await sendNotificationEmail({
    from: {
      name: 'AtiSunya Trainer Network',
      address: CONTACT_FROM_EMAIL,
    },
    to: MCT_TRAINER_REGISTRATION_TO_EMAILS,
    cc: MCT_TRAINER_REGISTRATION_CC_EMAILS,
    replyTo: {
      name: sanitizeEmailHeaderValue(registration.fullName),
      address: registration.email,
    },
    subject: `MCT trainer registration from ${sanitizeEmailHeaderValue(
      registration.fullName
    )}`,
    text: buildMctTrainerRegistrationEmailText(registration, submittedAt),
    html: buildMctTrainerRegistrationEmailHtml(registration, submittedAt),
    attachments: [
      {
        filename: registration.resume.name,
        contentType: registration.resume.contentType,
        contentBytes: registration.resume.contentBytes,
      },
    ],
  });
}

async function sendMctTrainerWelcomeEmail(registration) {
  await sendNotificationEmail({
    from: {
      name: 'AtiSunya Learning & Training Team',
      address: CONTACT_FROM_EMAIL,
    },
    to: registration.email,
    subject: 'Welcome to the AtiSunya Trainer Network',
    text: buildMctTrainerWelcomeEmailText(registration),
    html: buildMctTrainerWelcomeEmailHtml(registration),
  });
}

async function sendNotificationEmail(message) {
  if (isGraphEmailConfigured()) {
    await sendGraphEmail(message);
    return;
  }

  const transporter = getContactTransporter();
  await verifyContactTransporter(transporter);
  await transporter.sendMail({
    ...message,
    attachments: message.attachments?.map((attachment) => ({
      filename: attachment.filename,
      content: attachment.content || Buffer.from(attachment.contentBytes || '', 'base64'),
      contentType: attachment.contentType,
    })),
  });
}

function isEmailSendingConfigured() {
  return isGraphEmailConfigured() || Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS);
}

function isGraphEmailConfigured() {
  return Boolean(GRAPH_FROM_EMAIL && GRAPH_TENANT_ID && GRAPH_CLIENT_ID && GRAPH_CLIENT_SECRET);
}

async function sendGraphEmail(message) {
  validateGraphEmailConfig();

  // Graph's sendMail always sends as the mailbox in the URL path -- the
  // message's "from" field is otherwise ignored. Let a message pick a
  // different sending mailbox (e.g. HR) by address; default to the
  // configured GRAPH_FROM_EMAIL for everything else.
  const sendingMailbox = message.from?.address || GRAPH_FROM_EMAIL;

  const accessToken = await getGraphAccessToken();
  const response = await fetch(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sendingMailbox)}/sendMail`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: toGraphMessage(message),
        saveToSentItems: false,
      }),
    }
  );

  if (!response.ok) {
    throw new Error(`Microsoft Graph sendMail failed: ${await response.text()}`);
  }
}

async function handleNmbTrackerRequest(req, url) {
  try {
    // A dedicated Azure app can be used for the tracker (NMB_GRAPH_*); falls back to the email app (GRAPH_*).
    const creds = {
      tenantId: (process.env.NMB_GRAPH_TENANT_ID || GRAPH_TENANT_ID).trim(),
      clientId: (process.env.NMB_GRAPH_CLIENT_ID || GRAPH_CLIENT_ID).trim(),
      clientSecret: process.env.NMB_GRAPH_CLIENT_SECRET || GRAPH_CLIENT_SECRET,
    };
    const payload = await getNmbTrackerPayload(
      {
        getGraphAccessToken: () => getGraphAccessToken(creds),
        graphConfigured: () => Boolean(creds.tenantId && creds.clientId && creds.clientSecret),
      },
      { force: url.searchParams.get('refresh') === '1' }
    );
    return json(200, payload, req);
  } catch (error) {
    console.error('NMB tracker load failed:', error);
    return json(error.status || 502, { ok: false, message: error.message }, req);
  }
}

async function getGraphAccessToken({
  tenantId = GRAPH_TENANT_ID,
  clientId = GRAPH_CLIENT_ID,
  clientSecret = GRAPH_CLIENT_SECRET,
} = {}) {
  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(
      tenantId
    )}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'client_credentials',
        scope: 'https://graph.microsoft.com/.default',
      }),
    }
  );

  const payload = await response.json().catch(() => null);

  if (!response.ok || !payload?.access_token) {
    throw new Error(
      `Microsoft Graph token request failed: ${JSON.stringify(payload || { status: response.status })}`
    );
  }

  return payload.access_token;
}

function toGraphMessage(message) {
  const graphMessage = {
    subject: message.subject,
    body: {
      contentType: 'HTML',
      content: message.html || escapeHtml(message.text || ''),
    },
    toRecipients: toGraphRecipients(message.to),
    ccRecipients: message.cc ? toGraphRecipients(message.cc) : undefined,
    replyTo: message.replyTo ? toGraphRecipients(message.replyTo) : undefined,
    attachments: message.attachments?.map(toGraphAttachment),
  };

  if (!graphMessage.attachments?.length) {
    delete graphMessage.attachments;
  }

  if (!graphMessage.replyTo?.length) {
    delete graphMessage.replyTo;
  }

  if (!graphMessage.ccRecipients?.length) {
    delete graphMessage.ccRecipients;
  }

  return graphMessage;
}

function toGraphRecipients(value) {
  const recipients = Array.isArray(value) ? value : [value];

  return recipients
    .map((recipient) => {
      if (typeof recipient === 'string') {
        return {
          emailAddress: {
            address: recipient,
          },
        };
      }

      return {
        emailAddress: {
          name: recipient.name,
          address: recipient.address,
        },
      };
    })
    .filter((recipient) => recipient.emailAddress.address);
}

function toGraphAttachment(attachment) {
  return {
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: attachment.filename,
    contentType: attachment.contentType || 'application/octet-stream',
    contentBytes:
      attachment.contentBytes ||
      Buffer.from(attachment.content || '').toString('base64'),
  };
}

function validateGraphEmailConfig() {
  if (!GRAPH_FROM_EMAIL) {
    throw createContactEmailConfigError('Missing GRAPH_FROM_EMAIL.');
  }

  if (!GRAPH_TENANT_ID) {
    throw createContactEmailConfigError('Missing GRAPH_TENANT_ID.');
  }

  if (!GRAPH_CLIENT_ID) {
    throw createContactEmailConfigError('Missing GRAPH_CLIENT_ID.');
  }

  if (!GRAPH_CLIENT_SECRET) {
    throw createContactEmailConfigError('Missing GRAPH_CLIENT_SECRET.');
  }
}

function getContactTransporter() {
  if (!SMTP_HOST) {
    throw createContactEmailConfigError('Missing SMTP_HOST.');
  }

  if (!SMTP_USER) {
    throw createContactEmailConfigError('Missing SMTP_USER.');
  }

  if (!SMTP_PASS) {
    throw createContactEmailConfigError('Missing SMTP_PASS.');
  }

  if (!CONTACT_TO_EMAIL) {
    throw createContactEmailConfigError('Missing CONTACT_TO_EMAIL.');
  }

  if (!CONTACT_FROM_EMAIL) {
    throw createContactEmailConfigError('Missing CONTACT_FROM_EMAIL.');
  }

  if (!contactTransporter) {
    contactTransporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS,
      },
      tls: {
        ciphers: 'SSLv3',
      },
    });
  }

  return contactTransporter;
}

async function verifyContactTransporter(transporter) {
  if (contactTransporterVerified) {
    return;
  }

  await transporter.verify();
  contactTransporterVerified = true;
  console.log('SMTP server is ready to send emails.');
}

function buildContactEmailText(contact, submittedAt) {
  return [
    'New contact form submission',
    '',
    `Name: ${contact.fullName}`,
    `Email: ${contact.email}`,
    `Phone: ${contact.phone || 'NA'}`,
    `Service: ${contact.service}`,
    `Submitted at: ${submittedAt}`,
    '',
    'Message:',
    contact.message,
  ].join('\n');
}

function buildContactEmailHtml(contact, submittedAt) {
  const rows = [
    ['Name', contact.fullName],
    ['Email', contact.email],
    ['Phone', contact.phone || 'NA'],
    ['Service', contact.service],
    ['Submitted at', submittedAt],
  ]
    .map(
      ([label, value]) => `
        <tr>
          <th align="left" style="padding: 8px 12px; border: 1px solid #ddd; background: #f7f7f7;">${escapeHtml(label)}</th>
          <td style="padding: 8px 12px; border: 1px solid #ddd;">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  return `
    <!doctype html>
    <html lang="en">
      <body style="font-family: Arial, sans-serif; color: #222; line-height: 1.5;">
        <h2 style="margin: 0 0 16px;">New contact form submission</h2>
        <table style="border-collapse: collapse; margin-bottom: 18px;">
          ${rows}
        </table>
        <p style="margin: 0 0 8px;"><strong>Message</strong></p>
        <div style="white-space: pre-wrap; border: 1px solid #ddd; padding: 12px;">${escapeHtml(
          contact.message
        )}</div>
      </body>
    </html>`;
}

function buildMctEnrollmentEmailText(enrollment, submittedAt) {
  return [
    'New MCT enrollment request',
    '',
    `Name: ${enrollment.fullName}`,
    `Email: ${enrollment.email}`,
    `Phone: ${enrollment.phone}`,
    `Preferred date/time: ${enrollment.preferredDateTime}`,
    `Subject: ${enrollment.subject}`,
    `Submitted at: ${submittedAt}`,
    '',
    'Message:',
    enrollment.message,
  ].join('\n');
}

function buildMctEnrollmentEmailHtml(enrollment, submittedAt) {
  const rows = [
    ['Name', enrollment.fullName],
    ['Email', enrollment.email],
    ['Phone', enrollment.phone],
    ['Preferred date/time', enrollment.preferredDateTime],
    ['Subject', enrollment.subject],
    ['Submitted at', submittedAt],
  ]
    .map(
      ([label, value]) => `
        <tr>
          <th align="left" style="padding: 8px 12px; border: 1px solid #ddd; background: #f7f7f7;">${escapeHtml(label)}</th>
          <td style="padding: 8px 12px; border: 1px solid #ddd;">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  return `
    <!doctype html>
    <html lang="en">
      <body style="font-family: Arial, sans-serif; color: #222; line-height: 1.5;">
        <h2 style="margin: 0 0 16px;">New MCT enrollment request</h2>
        <table style="border-collapse: collapse; margin-bottom: 18px;">
          ${rows}
        </table>
        <p style="margin: 0 0 8px;"><strong>Message</strong></p>
        <div style="white-space: pre-wrap; border: 1px solid #ddd; padding: 12px;">${escapeHtml(
          enrollment.message
        )}</div>
      </body>
    </html>`;
}

function buildMctTrainerRegistrationEmailText(registration, submittedAt) {
  return [
    'New Microsoft Certified Trainer registration',
    '',
    `Name: ${registration.fullName}`,
    `Email: ${registration.email}`,
    `Phone: ${registration.phone}`,
    `Country: ${registration.country}`,
    `LinkedIn: ${registration.linkedInProfile || 'NA'}`,
    `MCT ID: ${registration.mctId}`,
    `MCT status: ${registration.mctStatus}`,
    `Years of training experience: ${registration.yearsOfExperience}`,
    `Areas of expertise: ${registration.expertise.join(', ') || 'NA'}`,
    `Preferred training mode: ${registration.preferredTrainingMode}`,
    `Languages spoken: ${registration.languagesSpoken}`,
    `Additional certifications: ${registration.additionalCertifications || 'NA'}`,
    `Resume: ${registration.resume.name}`,
    `Submitted at: ${submittedAt}`,
    '',
    'Professional summary:',
    registration.professionalSummary,
  ].join('\n');
}

function buildMctTrainerRegistrationEmailHtml(registration, submittedAt) {
  const rows = [
    ['Name', registration.fullName],
    ['Email', registration.email],
    ['Phone', registration.phone],
    ['Country', registration.country],
    ['LinkedIn', registration.linkedInProfile || 'NA'],
    ['MCT ID', registration.mctId],
    ['MCT status', registration.mctStatus],
    ['Years of training experience', registration.yearsOfExperience],
    ['Areas of expertise', registration.expertise.join(', ') || 'NA'],
    ['Preferred training mode', registration.preferredTrainingMode],
    ['Languages spoken', registration.languagesSpoken],
    ['Additional certifications', registration.additionalCertifications || 'NA'],
    ['Resume', registration.resume.name],
    ['Submitted at', submittedAt],
  ]
    .map(
      ([label, value]) => `
        <tr>
          <th align="left" style="padding: 8px 12px; border: 1px solid #ddd; background: #f7f7f7;">${escapeHtml(label)}</th>
          <td style="padding: 8px 12px; border: 1px solid #ddd;">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  return `
    <!doctype html>
    <html lang="en">
      <body style="font-family: Arial, sans-serif; color: #222; line-height: 1.5;">
        <h2 style="margin: 0 0 16px;">New Microsoft Certified Trainer registration</h2>
        <table style="border-collapse: collapse; margin-bottom: 18px;">
          ${rows}
        </table>
        <p style="margin: 0 0 8px;"><strong>Professional summary</strong></p>
        <div style="white-space: pre-wrap; border: 1px solid #ddd; padding: 12px;">${escapeHtml(
          registration.professionalSummary
        )}</div>
      </body>
    </html>`;
}

function buildMctTrainerWelcomeEmailText(registration) {
  return [
    'Hello ' + registration.fullName + ',',
    '',
    'Thank you for registering your interest in joining the AtiSunya Trainer Network.',
    '',
    'We are excited to connect with talented Microsoft Certified Trainers from around the world and explore opportunities for collaboration across corporate training engagements, certification bootcamps, workshops, and Microsoft technology programs.',
    '',
    'Our team will review your profile and reach out when opportunities align with your expertise and experience.',
    '',
    'We look forward to working with you and building impactful learning experiences together.',
    '',
    'Best Regards,',
    'AtiSunya Learning & Training Team',
    'AtiSunya',
  ].join('\n');
}

function buildMctTrainerWelcomeEmailHtml(registration) {
  return `
    <!doctype html>
    <html lang="en">
      <body style="margin: 0; font-family: Arial, sans-serif; color: #222; line-height: 1.55; background: #f5f7fb;">
        <div style="max-width: 640px; margin: 0 auto; padding: 28px 16px;">
          <div style="background: #ffffff; border: 1px solid #e6e8ef; padding: 28px;">
            <h1 style="margin: 0 0 18px; font-size: 26px; color: #111827;">Welcome to the AtiSunya Trainer Network</h1>
            <p>Hello ${escapeHtml(registration.fullName)},</p>
            <p>Thank you for registering your interest in joining the AtiSunya Trainer Network.</p>
            <p>We are excited to connect with talented Microsoft Certified Trainers from around the world and explore opportunities for collaboration across corporate training engagements, certification bootcamps, workshops, and Microsoft technology programs.</p>
            <p>Our team will review your profile and reach out when opportunities align with your expertise and experience.</p>
            <p>We look forward to working with you and building impactful learning experiences together.</p>
            <p style="margin: 24px 0 0;">Best Regards,<br />AtiSunya Learning &amp; Training Team<br />AtiSunya</p>
          </div>
        </div>
      </body>
    </html>`;
}

function createContactEmailConfigError(message) {
  const error = new Error(message);
  error.code = 'CONTACT_EMAIL_CONFIG_ERROR';
  return error;
}

function isContactEmailConfigError(error) {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'CONTACT_EMAIL_CONFIG_ERROR'
  );
}

function validateCreateOrderPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Request body is required.' };
  }

  const { amount, currency, course, customer } = data;

  if (!Number.isInteger(amount) || amount <= 0) {
    return { ok: false, error: 'Amount must be a positive integer in the smallest currency unit.' };
  }

  if (!supportedCurrencies.has(String(currency).toUpperCase())) {
    return { ok: false, error: 'Unsupported currency.' };
  }

  if (!course || typeof course !== 'string') {
    return { ok: false, error: 'Course is required.' };
  }

  if (!customer || typeof customer !== 'object') {
    return { ok: false, error: 'Customer details are required.' };
  }

  const normalizedCustomer = {
    firstName: normalizeString(customer.firstName),
    lastName: normalizeString(customer.lastName),
    fullName:
      normalizeString(customer.fullName) ||
      [normalizeString(customer.firstName), normalizeString(customer.lastName)]
        .filter(Boolean)
        .join(' '),
    email: normalizeString(customer.email),
    phone: normalizeString(customer.phone),
    company: normalizeString(customer.company),
    addressLine1: normalizeString(customer.addressLine1 || customer.address),
    addressLine2: normalizeString(customer.addressLine2),
    city: normalizeString(customer.city),
    state: normalizeString(customer.state),
    pincode: normalizeString(customer.pincode),
    pan: normalizeString(customer.pan).toUpperCase(),
    gstn: normalizeString(customer.gstn).toUpperCase(),
    paymentMethod: normalizePaymentMethod(customer.paymentMethod),
  };

  const requiredFields = [
    'firstName',
    'lastName',
    'fullName',
    'email',
    'phone',
    'addressLine1',
    'state',
    'pincode',
  ];

  for (const field of requiredFields) {
    if (!normalizedCustomer[field]) {
      return { ok: false, error: `Customer field "${field}" is required.` };
    }
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedCustomer.email)) {
    return { ok: false, error: 'Customer email is invalid.' };
  }

  if (normalizedCustomer.phone.replace(/\D/g, '').length < 10) {
    return { ok: false, error: 'Customer phone number is invalid.' };
  }

  if (
    normalizedCustomer.pincode &&
    !/^[A-Z0-9][A-Z0-9\s-]{2,11}$/i.test(normalizedCustomer.pincode)
  ) {
    return { ok: false, error: 'Customer pincode or postal code is invalid.' };
  }

  if (normalizedCustomer.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(normalizedCustomer.pan)) {
    return { ok: false, error: 'Customer PAN format is invalid.' };
  }

  if (
    normalizedCustomer.gstn &&
    !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(normalizedCustomer.gstn)
  ) {
    return { ok: false, error: 'Customer GSTIN format is invalid.' };
  }

  if (!supportedPaymentMethods.has(normalizedCustomer.paymentMethod)) {
    return { ok: false, error: 'Unsupported payment method.' };
  }

  return {
    ok: true,
    data: {
      amount,
      currency: String(currency).toUpperCase(),
      course: String(course).trim(),
      customer: normalizedCustomer,
    },
  };
}

function validateContactPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Request body is required.' };
  }

  const fullName = typeof data.fullName === 'string' ? data.fullName.trim() : '';
  const email = typeof data.email === 'string' ? data.email.trim() : '';
  const phone = typeof data.phone === 'string' ? data.phone.trim() : '';
  const service = typeof data.service === 'string' ? data.service.trim() : '';
  const message = typeof data.message === 'string' ? data.message.trim() : '';

  if (!fullName) {
    return { ok: false, error: 'Full name is required.' };
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'A valid email address is required.' };
  }

  const parsedPhone = parsePhoneNumberFromString(phone);
  if (
    !parsedPhone ||
    !parsedPhone.isValid() ||
    parsedPhone.number.length > 16 ||
    !/^\+[1-9]\d{7,14}$/.test(parsedPhone.number) ||
    /^(\d)\1{6,}$/.test(parsedPhone.nationalNumber)
  ) {
    return { ok: false, error: 'Please enter a valid phone number.' };
  }

  if (!service) {
    return { ok: false, error: 'Service is required.' };
  }

  if (!message) {
    return { ok: false, error: 'Message is required.' };
  }

  return {
    ok: true,
    data: {
      fullName,
      email,
      phone: parsedPhone.number,
      service,
      message,
    },
  };
}

function validateMctEnrollmentPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Request body is required.' };
  }

  const fullName = getObjectString(data, 'fullName');
  const email = getObjectString(data, 'email').toLowerCase();
  const phone = getObjectString(data, 'phone');
  const preferredDateTime = getObjectString(data, 'preferredDateTime');
  const subject = getObjectString(data, 'subject') || 'MCT Enrollment Inquiry';
  const message = getObjectString(data, 'message');

  if (!fullName) {
    return { ok: false, error: 'Full name is required.' };
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'A valid email address is required.' };
  }

  if (!phone) {
    return { ok: false, error: 'Phone number is required.' };
  }

  if (!preferredDateTime) {
    return { ok: false, error: 'Preferred date/time is required.' };
  }

  if (!message) {
    return { ok: false, error: 'Message is required.' };
  }

  return {
    ok: true,
    data: {
      fullName,
      email,
      phone,
      preferredDateTime,
      subject,
      message,
    },
  };
}

async function validateMctTrainerRegistrationPayload(data) {
  const fullName = getFormString(data, 'fullName');
  const email = getFormString(data, 'email').toLowerCase();
  const phone = getFormString(data, 'phone');
  const country = getFormString(data, 'country');
  const linkedInProfile = getFormString(data, 'linkedInProfile');
  const mctId = getFormString(data, 'mctId');
  const mctStatus = getFormString(data, 'mctStatus');
  const yearsOfExperience = getFormString(data, 'yearsOfExperience');
  const expertise = data
    .getAll('expertise')
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean);
  const preferredTrainingMode = getFormString(data, 'preferredTrainingMode');
  const languagesSpoken = getFormString(data, 'languagesSpoken');
  const additionalCertifications = getFormString(data, 'additionalCertifications');
  const professionalSummary = getFormString(data, 'professionalSummary');
  const resumeFile = data.get('resume');

  if (!fullName) {
    return { ok: false, error: 'Full name is required.' };
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'A valid email address is required.' };
  }

  if (!phone) {
    return { ok: false, error: 'Phone number is required.' };
  }

  if (!country) {
    return { ok: false, error: 'Country is required.' };
  }

  if (!mctId) {
    return { ok: false, error: 'Microsoft Certified Trainer ID is required.' };
  }

  if (!mctStatus) {
    return { ok: false, error: 'MCT status is required.' };
  }

  if (!yearsOfExperience) {
    return { ok: false, error: 'Years of training experience is required.' };
  }

  if (!expertise.length) {
    return { ok: false, error: 'Please select at least one area of expertise.' };
  }

  if (!preferredTrainingMode) {
    return { ok: false, error: 'Preferred training mode is required.' };
  }

  if (!languagesSpoken) {
    return { ok: false, error: 'Languages spoken is required.' };
  }

  if (!isUploadedFile(resumeFile)) {
    return { ok: false, error: 'Resume upload is required.' };
  }

  const maxResumeBytes = 10 * 1024 * 1024;

  if (resumeFile.size > maxResumeBytes) {
    return { ok: false, error: 'Resume must be 10 MB or smaller.' };
  }

  return {
    ok: true,
    data: {
      fullName,
      email,
      phone,
      country,
      linkedInProfile,
      mctId,
      mctStatus,
      yearsOfExperience,
      expertise,
      preferredTrainingMode,
      languagesSpoken,
      additionalCertifications,
      professionalSummary,
      resume: {
        name: sanitizeAttachmentName(resumeFile.name || 'resume'),
        contentType: resumeFile.type || 'application/octet-stream',
        contentBytes: Buffer.from(await resumeFile.arrayBuffer()).toString('base64'),
      },
    },
  };
}

function safeJson(req) {
  return req
    .json()
    .then((data) => ({ ok: true, data }))
    .catch(() => ({ ok: false }));
}

function safeFormData(req) {
  return req
    .formData()
    .then((data) => ({ ok: true, data }))
    .catch(() => ({ ok: false }));
}

function json(status, data, req = null) {
  return withCors(
    req,
    new Response(JSON.stringify(data, null, 2), {
      status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
        'Surrogate-Control': 'no-store',
      },
    })
  );
}

function withCors(req, response) {
  const nextHeaders = new Headers(response.headers);
  const requestOrigin = req?.headers.get('origin');
  const requestHeaders = req?.headers.get('access-control-request-headers');
  const isAllowedLocalhostOrigin =
    typeof requestOrigin === 'string' &&
    /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(requestOrigin);

  const allowOrigin =
    requestOrigin && (ALLOWED_ORIGINS.includes(requestOrigin) || isAllowedLocalhostOrigin)
      ? requestOrigin
      : ALLOWED_ORIGINS[0] || 'http://localhost:5173';

  nextHeaders.set('Access-Control-Allow-Origin', allowOrigin);
  nextHeaders.set('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  nextHeaders.set('Access-Control-Allow-Headers', buildAllowedCorsHeaders(requestHeaders));
  nextHeaders.set('Vary', 'Origin');

  return new Response(response.body, {
    status: response.status,
    headers: nextHeaders,
  });
}

function ensureDataStore() {
  if (!existsSync(dataDir)) {
    try {
      mkdirSync(dataDir, { recursive: true });
    } catch (error) {
      if (!isPermissionError(error)) {
        throw error;
      }

      const fallbackDataDir = join(__dirname, 'data');

      if (dataDir === fallbackDataDir) {
        throw error;
      }

      console.warn(
        `Cannot write to CMS_DATA_DIR "${dataDir}". Falling back to "${fallbackDataDir}".`
      );

      dataDir = fallbackDataDir;
      setDataStorePaths(dataDir);
      mkdirSync(dataDir, { recursive: true });
    }
  }

  ensureJsonFile(paymentsFile, { payments: [] });
  ensureJsonFile(careerOpeningsFile, []);
  ensureJsonFile(careerApplicationsFile, []);
  ensureJsonFile(careersSettingsFile, DEFAULT_CAREERS_SETTINGS);
  ensureJsonFile(blogPostsFile, []);
  ensureJsonFile(blogCommentsFile, []);

  if (!existsSync(newsletterStoreFile)) {
    writeFileSync(newsletterStoreFile, '', 'utf8');
  }
}

function setDataStorePaths(directory) {
  paymentsFile = join(directory, 'payments.json');
  careerOpeningsFile = join(directory, 'career-openings.json');
  careerApplicationsFile = join(directory, 'career-applications.json');
  careersSettingsFile = join(directory, 'careers-settings.json');
  blogPostsFile = join(directory, 'blog-posts.json');
  blogCommentsFile = join(directory, 'blog-comments.json');
  newsletterStoreFile = join(directory, 'newsletter-subscribers.jsonl');
}

async function getMongoDb() {
  if (!MONGODB_URI) {
    return null;
  }

  if (mongoDb) {
    return mongoDb;
  }

  if (!mongoConnectionPromise) {
    mongoConnectionPromise = MongoClient.connect(MONGODB_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
      serverApi: {
        version: ServerApiVersion.v1,
        strict: false,
        deprecationErrors: true,
      },
    })
      .then((client) => {
        mongoClient = client;
        mongoDb = client.db(MONGODB_DB_NAME);
        console.log(`MongoDB connected: ${MONGODB_DB_NAME}`);
        return mongoDb;
      })
      .catch((error) => {
        console.error(
          MONGODB_REQUIRE_CONNECTION
            ? 'MongoDB connection failed. CMS storage is unavailable:'
            : 'MongoDB connection failed. Falling back to JSON storage:',
          error
        );
        mongoConnectionPromise = null;

        if (MONGODB_REQUIRE_CONNECTION) {
          throw error;
        }

        return null;
      });
  }

  return mongoConnectionPromise;
}

async function getCollection(name) {
  const db = await getMongoDb();
  return db ? db.collection(name) : null;
}

async function ensureMongoIndexes() {
  const db = await getMongoDb();

  if (!db) {
    return;
  }

  await Promise.all([
    db.collection('careerOpenings').createIndex({ id: 1 }, { unique: true }),
    db.collection('careerOpenings').createIndex({ slug: 1 }),
    db.collection('careerApplications').createIndex({ id: 1 }, { unique: true }),
    db.collection('careerApplications').createIndex({ submittedAt: -1 }),
    db.collection('careersSettings').createIndex({ id: 1 }, { unique: true }),
    db.collection('blogPosts').createIndex({ id: 1 }, { unique: true }),
    db.collection('blogPosts').createIndex({ slug: 1 }),
    db.collection('blogComments').createIndex({ id: 1 }, { unique: true }),
    db.collection('blogComments').createIndex({ postSlug: 1, createdAt: -1 }),
    db.collection('newsletterSubscriptions').createIndex({ email: 1 }, { unique: true }),
    db.collection('contactSubmissions').createIndex({ submittedAt: -1 }),
    db.collection('payments').createIndex({ orderId: 1 }, { sparse: true }),
    db.collection('payments').createIndex({ paymentId: 1 }, { sparse: true }),
  ]);
}

function withoutMongoId(document) {
  if (!document || typeof document !== 'object') {
    return document;
  }

  const { _id, ...rest } = document;
  return rest;
}

async function readCollectionArray(collectionName, filePath, fallback = []) {
  const collection = await getCollection(collectionName);

  if (collection) {
    if (
      MONGODB_IMPORT_JSON_ON_EMPTY &&
      !hydratedMongoCollections.has(collectionName) &&
      existsSync(filePath)
    ) {
      const count = await collection.estimatedDocumentCount();
      const existingData = readJsonArrayFile(filePath, fallback);

      if (count === 0 && existingData.length) {
        await collection.insertMany(existingData, { ordered: false });
      }

      hydratedMongoCollections.add(collectionName);
    }

    return collection.find({}, { projection: { _id: 0 } }).toArray();
  }

  return readJsonArrayFile(filePath, fallback);
}

async function replaceCollectionArray(collectionName, filePath, data) {
  const collection = await getCollection(collectionName);

  if (collection) {
    await collection.deleteMany({});
    if (data.length) {
      await collection.insertMany(data, { ordered: false });
    }
    return;
  }

  writeJsonFile(filePath, data);
}

async function readCollectionObject(collectionName, filePath, fallback = {}) {
  const collection = await getCollection(collectionName);

  if (collection) {
    const document = await collection.findOne({ id: 'settings' }, { projection: { _id: 0 } });

    if (document) {
      return withoutMongoId(document);
    }

    const existingData = readJsonObjectFile(filePath, fallback);
    await collection.updateOne(
      { id: 'settings' },
      { $set: { id: 'settings', ...existingData } },
      { upsert: true }
    );
    return existingData;
  }

  return readJsonObjectFile(filePath, fallback);
}

async function writeCollectionObject(collectionName, filePath, data) {
  const collection = await getCollection(collectionName);

  if (collection) {
    await collection.updateOne(
      { id: 'settings' },
      { $set: { id: 'settings', ...data } },
      { upsert: true }
    );
    return;
  }

  writeJsonFile(filePath, data);
}

async function readPayments() {
  const collection = await getCollection('payments');

  if (collection) {
    const payments = await collection.find({}, { projection: { _id: 0 } }).toArray();
    return { payments };
  }

  return JSON.parse(readFileSync(paymentsFile, 'utf8'));
}

async function writePayments(data) {
  const collection = await getCollection('payments');

  if (collection) {
    await collection.deleteMany({});
    if (data.payments?.length) {
      await collection.insertMany(data.payments, { ordered: false });
    }
    return;
  }

  writeFileSync(paymentsFile, JSON.stringify(data, null, 2));
}

async function findPaymentRecord({ orderId, paymentId }) {
  const store = await readPayments();
  return (
    store.payments.find(
      (payment) =>
        (orderId && payment.orderId === orderId) || (paymentId && payment.paymentId === paymentId)
    ) || null
  );
}

async function upsertPaymentRecord(partial) {
  const collection = await getCollection('payments');

  if (collection) {
    const filters = [
      partial.orderId ? { orderId: partial.orderId } : null,
      partial.paymentId ? { paymentId: partial.paymentId } : null,
    ].filter(Boolean);

    await collection.updateOne(
      filters.length > 1 ? { $or: filters } : filters[0],
      { $set: partial },
      { upsert: true }
    );
    return;
  }

  const store = await readPayments();
  const index = store.payments.findIndex(
    (payment) =>
      payment.orderId === partial.orderId ||
      (partial.paymentId && payment.paymentId === partial.paymentId)
  );

  if (index >= 0) {
    store.payments[index] = {
      ...store.payments[index],
      ...partial,
    };
  } else {
    store.payments.push(partial);
  }

  await writePayments(store);
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  if (left.length !== right.length) {
    return false;
  }

  return timingSafeEqual(left, right);
}

function buildPublicPaymentSummary(payment, fallback = {}) {
  const entity = payment && typeof payment === 'object' ? payment : {};
  const cardEntity =
    entity.card && typeof entity.card === 'object'
      ? {
          network: entity.card.network || null,
          last4: entity.card.last4 || null,
          type: entity.card.type || null,
        }
      : null;

  return {
    id: entity.id || fallback.id || null,
    orderId: entity.order_id || fallback.orderId || null,
    status: entity.status || fallback.status || 'unknown',
    method: entity.method || null,
    amount: Number.isInteger(entity.amount) ? entity.amount : null,
    currency: entity.currency || null,
    captured: typeof entity.captured === 'boolean' ? entity.captured : null,
    email: entity.email || null,
    contact: entity.contact || null,
    bank: entity.bank || null,
    wallet: entity.wallet || null,
    vpa: entity.vpa || null,
    fee: Number.isInteger(entity.fee) ? entity.fee : null,
    tax: Number.isInteger(entity.tax) ? entity.tax : null,
    card: cardEntity,
    createdAt:
      typeof entity.created_at === 'number'
        ? new Date(entity.created_at * 1000).toISOString()
        : null,
  };
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function parseCsvList(value, fallback = []) {
  if (!value || typeof value !== 'string') {
    return fallback;
  }

  const items = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  return items.length ? items : fallback;
}

function normalizeSiteUrl(value) {
  const normalized = normalizeString(value).replace(/\/+$/, '');
  return normalized || 'https://www.atisunya.co';
}

function buildPublicUrl(path) {
  const normalizedPath = `/${String(path || '').replace(/^\/+/, '')}`;
  return `${PUBLIC_SITE_URL}${normalizedPath}`;
}

function normalizeString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isPermissionError(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM';
}

function normalizePaymentMethod(value) {
  const normalized = normalizeString(value).toLowerCase();

  if (normalized === 'qr_upi') {
    return 'upi';
  }

  if (normalized === 'bank_transfer') {
    return 'netbanking';
  }

  return normalized;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    const entities = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };

    return entities[char];
  });
}

function sanitizeEmailHeaderValue(value) {
  return String(value).replace(/[\r\n]+/g, ' ').trim();
}

function loadEnvFiles(filePaths) {
  for (const filePath of filePaths) {
    loadEnvFile(filePath);
  }
}

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) {
    return;
  }

  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const separatorIndex = trimmed.indexOf('=');

    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = unquoteEnvValue(trimmed.slice(separatorIndex + 1).trim());

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

// mongodb+srv:// needs dns.resolveSrv(), which goes through c-ares rather than
// the OS resolver. On some Windows setups c-ares ends up with only 127.0.0.1 in
// its server list, and since nothing listens there every lookup fails instantly
// with ECONNREFUSED -- even though nslookup and dns.lookup() work fine.
// Point c-ares at real resolvers when that happens. No-op on a healthy host.
function ensureUsableDnsResolvers() {
  const configured = parseCsvList(process.env.DNS_SERVERS);

  if (configured.length) {
    dns.setServers(configured);
    return;
  }

  let current = [];

  try {
    current = dns.getServers();
  } catch {
    current = [];
  }

  const isLoopback = (server) =>
    server === '127.0.0.1' || server === '::1' || server.startsWith('127.');

  if (current.length && !current.every(isLoopback)) {
    return;
  }

  try {
    dns.setServers(['1.1.1.1', '8.8.8.8']);
    console.warn(
      `DNS resolver list was unusable (${
        current.join(', ') || 'empty'
      }). Falling back to 1.1.1.1, 8.8.8.8. Override with DNS_SERVERS.`
    );
  } catch (error) {
    console.error('Failed to set fallback DNS servers:', error);
  }
}

function unquoteEnvValue(value) {
  const first = value.at(0);
  const last = value.at(-1);

  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    return value.slice(1, -1);
  }

  return value;
}

async function handleCareerApplication(req) {
  const body = await safeFormData(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid application form submission.' }, req);
  }

  const validation = await validateCareerApplicationPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  try {
    const record = await persistCareerApplicationRecord(validation.data);

    try {
      await sendCareerApplicationEmail(validation.data, record);
    } catch (error) {
      console.error('Career application email delivery failed:', error);
    }

    try {
      await sendCareerApplicationAcknowledgementEmail(validation.data, record);
    } catch (error) {
      console.error('Career application acknowledgement email delivery failed:', error);
    }

    return json(
      200,
      {
        ok: true,
        message: 'Thank you for applying. Our HR team will review your details and contact you soon.',
      },
      req
    );
  } catch (error) {
    console.error('Career application persistence failed:', error);
    return json(500, { error: 'Unable to save your application right now.' }, req);
  }
}

async function handleCareerOpeningsRequest(req) {
  const openings = (await readCareerOpenings())
    .filter((opening) => opening.status === 'active')
    .sort((left, right) =>
      (right.postedAt || right.updatedAt).localeCompare(left.postedAt || left.updatedAt)
    );

  return json(200, { ok: true, openings }, req);
}

async function handleAdminCareerOpeningsList(req) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  const openings = (await readCareerOpenings()).sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt)
  );
  return json(200, { ok: true, openings }, req);
}

async function handleAdminCareerOpeningCreate(req) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateCareerOpeningPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const openings = await readCareerOpenings();
  const now = new Date().toISOString();
  const opening = {
    id: randomUUID(),
    ...validation.data,
    postedAt: validation.data.postedAt || now,
    updatedAt: now,
  };

  await saveCareerOpening(opening, [opening, ...openings]);

  if (opening.status === 'active') {
    await safelyNotifyNewsletterSubscribers('job opening', () =>
      sendJobOpeningNewsletterEmail(opening)
    );
  }

  return json(200, { ok: true, opening }, req);
}

async function handleAdminCareerOpeningUpdate(req, openingId) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateCareerOpeningPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const openings = await readCareerOpenings();
  const currentOpening = openings.find((opening) => opening.id === openingId);

  if (!currentOpening) {
    return json(404, { error: 'Opening not found.' }, req);
  }

  const opening = {
    ...currentOpening,
    ...validation.data,
    postedAt: validation.data.postedAt || currentOpening.postedAt || currentOpening.updatedAt,
    updatedAt: new Date().toISOString(),
  };

  await saveCareerOpening(
    opening,
    openings.map((item) => (item.id === openingId ? opening : item))
  );

  if (currentOpening.status !== 'active' && opening.status === 'active') {
    await safelyNotifyNewsletterSubscribers('job opening', () =>
      sendJobOpeningNewsletterEmail(opening)
    );
  }

  return json(200, { ok: true, opening }, req);
}

async function handleAdminCareerOpeningDelete(req, openingId) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  const openings = await readCareerOpenings();

  if (!openings.some((opening) => opening.id === openingId)) {
    return json(404, { error: 'Opening not found.' }, req);
  }

  await deleteCareerOpening(openingId, openings.filter((opening) => opening.id !== openingId));
  return json(200, { ok: true }, req);
}

async function handleAdminCareerApplicationsList(req) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  const applications = (await readCareerApplications()).sort((left, right) =>
    right.submittedAt.localeCompare(left.submittedAt)
  );
  return json(200, { ok: true, applications }, req);
}

async function handleAdminCareerApplicationUpdate(req, applicationId) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateCareerApplicationStatusPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const applications = await readCareerApplications();
  const currentApplication = applications.find((item) => item.id === applicationId);

  if (!currentApplication) {
    return json(404, { error: 'Application not found.' }, req);
  }

  const application = {
    ...currentApplication,
    status: validation.data.status,
    updatedAt: new Date().toISOString(),
  };

  await saveCareerApplication(
    application,
    applications.map((item) => (item.id === applicationId ? application : item))
  );

  return json(200, { ok: true, application }, req);
}

async function handleAdminCareersSettingsGet(req) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  return json(200, { ok: true, settings: await readCareersSettings() }, req);
}

async function handleAdminCareersSettingsUpdate(req) {
  const authError = validateAdminRequest(req);

  if (authError) {
    return authError;
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateCareersSettingsPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  await writeCareersSettings(validation.data);
  return json(200, { ok: true, settings: validation.data }, req);
}

async function handleBlogPostsRequest(req) {
  const posts = (await readBlogPosts())
    .filter((post) => post.status === 'published')
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));

  return json(200, { ok: true, posts }, req);
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeCommonHtmlEntities(value) {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function toRssText(value) {
  return decodeCommonHtmlEntities(String(value ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function createRssXml(posts, builtAt = new Date()) {
  const items = posts.map(({ post, publishedAt }) => {
    const link = `${RSS_SITE_URL}/blog/${encodeURIComponent(post.slug)}`;
    const title = escapeXml(post.title);
    const description = escapeXml(toRssText(post.excerpt || post.content));
    const authorName = toRssText(post.authorName);
    const authorEmail = String(post.authorEmail || '').trim();
    const hasAuthorEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authorEmail);
    const author = hasAuthorEmail
      ? `    <author>${escapeXml(authorEmail)}${authorName ? ` (${escapeXml(authorName)})` : ''}</author>\n`
      : '';
    const creator = authorName ? `    <dc:creator>${escapeXml(authorName)}</dc:creator>\n` : '';

    return `  <item>\n    <title>${title}</title>\n    <link>${escapeXml(link)}</link>\n    <description>${description}</description>\n    <pubDate>${publishedAt.toUTCString()}</pubDate>\n    <guid isPermaLink="true">${escapeXml(link)}</guid>\n${author}${creator}  </item>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">\n<channel>\n  <title>AtiSunya Blog</title>\n  <link>${RSS_SITE_URL}/blog</link>\n  <description>Latest published insights from AtiSunya on cloud, AI, cybersecurity, and enterprise technology.</description>\n  <language>en-IN</language>\n  <lastBuildDate>${builtAt.toUTCString()}</lastBuildDate>\n  <atom:link href="${RSS_SITE_URL}/feed.xml" rel="self" type="application/rss+xml" />\n${items.join('\n')}\n</channel>\n</rss>\n`;
}

async function handleRssFeedRequest(req) {
  try {
    const posts = (await readBlogPosts())
      .filter((post) => post.status === 'published' && post.slug && post.title)
      .map((post) => ({ post, publishedAt: new Date(post.publishedAt) }))
      .filter(({ publishedAt }) => !Number.isNaN(publishedAt.getTime()))
      .sort((left, right) => right.publishedAt.getTime() - left.publishedAt.getTime())
      .slice(0, 50);
    const response = new Response(createRssXml(posts), {
      status: 200,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
        'Vercel-CDN-Cache-Control': 'max-age=300, stale-while-revalidate=600',
        'Vercel-Cache-Tag': 'blog-feed',
      },
    });

    return withCors(req, response);
  } catch (error) {
    console.error('Unable to build the AtiSunya RSS feed:', error);
    const response = new Response(createRssXml([]), {
      status: 503,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'no-store',
        'Vercel-CDN-Cache-Control': 'no-store',
      },
    });

    return withCors(req, response);
  }
}

async function handleBlogPostDetailsRequest(req, slug) {
  const post = (await readBlogPosts()).find(
    (item) => item.slug === slug && item.status === 'published'
  );

  if (!post) {
    return json(404, { error: 'Blog post not found.' }, req);
  }

  return json(200, { ok: true, post }, req);
}

async function handleBlogCommentsList(req, slug) {
  const post = (await readBlogPosts()).find(
    (item) => item.slug === slug && item.status === 'published'
  );

  if (!post) {
    return json(404, { error: 'Blog post not found.' }, req);
  }

  const comments = (await readBlogComments())
    .filter((comment) => comment.postSlug === slug && comment.status === 'approved')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  return json(200, { ok: true, comments }, req);
}

async function handleBlogCommentCreate(req, slug) {
  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateBlogCommentPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const post = (await readBlogPosts()).find(
    (item) => item.slug === slug && item.status === 'published'
  );

  if (!post) {
    return json(404, { error: 'Blog post not found.' }, req);
  }

  const now = new Date().toISOString();
  const comment = {
    id: randomUUID(),
    postSlug: slug,
    firstName: validation.data.firstName,
    lastName: validation.data.lastName,
    fullName: `${validation.data.firstName} ${validation.data.lastName}`.trim(),
    email: validation.data.email,
    phone: validation.data.phone,
    message: validation.data.message,
    status: 'approved',
    createdAt: now,
    updatedAt: now,
  };

  const comments = await readBlogComments();
  await saveBlogComment(comment, [comment, ...comments]);
  return json(201, { ok: true, comment }, req);
}

async function handleAdminBlogPostsList(req) {
  const authError = validateAdminRequest(req, 'blog');

  if (authError) {
    return authError;
  }

  const posts = (await readBlogPosts()).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return json(200, { ok: true, posts }, req);
}

async function handleAdminBlogPostCreate(req) {
  const authError = validateAdminRequest(req, 'blog');

  if (authError) {
    return authError;
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateBlogPostPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const posts = await readBlogPosts();
  const now = new Date().toISOString();
  const post = {
    id: randomUUID(),
    ...validation.data,
    publishedAt: validation.data.status === 'published' ? now : '',
    createdAt: now,
    updatedAt: now,
  };

  await saveBlogPost(post, [post, ...posts]);

  if (post.status === 'published') {
    await safelyNotifyNewsletterSubscribers('blog post', () =>
      sendBlogPostNewsletterEmail(post)
    );
  }

  return json(200, { ok: true, post }, req);
}

async function handleAdminBlogPostUpdate(req, postId) {
  const authError = validateAdminRequest(req, 'blog');

  if (authError) {
    return authError;
  }

  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateBlogPostPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  const posts = await readBlogPosts();
  const currentPost = posts.find((post) => post.id === postId);

  if (!currentPost) {
    return json(404, { error: 'Post not found.' }, req);
  }

  const now = new Date().toISOString();
  const post = {
    ...currentPost,
    ...validation.data,
    publishedAt:
      validation.data.status === 'published'
        ? currentPost.publishedAt || now
        : currentPost.publishedAt,
    updatedAt: now,
  };

  await saveBlogPost(post, posts.map((item) => (item.id === postId ? post : item)));

  if (currentPost.status !== 'published' && post.status === 'published') {
    await safelyNotifyNewsletterSubscribers('blog post', () =>
      sendBlogPostNewsletterEmail(post)
    );
  }

  return json(200, { ok: true, post }, req);
}

async function handleAdminBlogPostDelete(req, postId) {
  const authError = validateAdminRequest(req, 'blog');

  if (authError) {
    return authError;
  }

  const posts = await readBlogPosts();

  if (!posts.some((post) => post.id === postId)) {
    return json(404, { error: 'Post not found.' }, req);
  }

  await deleteBlogPost(postId, posts.filter((post) => post.id !== postId));
  return json(200, { ok: true }, req);
}

async function handleAdminBlogImageUpload(req) {
  const authError = validateAdminRequest(req, 'blog');

  if (authError) {
    return authError;
  }

  const body = await safeFormData(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid upload request.' }, req);
  }

  const imageFile = body.data.get('image');

  if (!isUploadedFile(imageFile)) {
    return json(400, { error: 'A blog image is required.' }, req);
  }

  try {
    const image = await uploadBlogImageToCloudinary(imageFile);
    return json(200, { ok: true, image }, req);
  } catch (error) {
    return json(
      500,
      {
        error: error instanceof Error ? error.message : 'Unable to upload this image right now.',
      },
      req
    );
  }
}

async function handleNewsletterSubscribe(req) {
  const body = await safeJson(req);

  if (!body.ok) {
    return json(400, { error: 'Invalid JSON body.' }, req);
  }

  const validation = validateNewsletterPayload(body.data);

  if (!validation.ok) {
    return json(400, { error: validation.error }, req);
  }

  if (validation.data.isBotSubmission) {
    return json(
      200,
      {
        ok: true,
        message: 'Thank you for subscribing to the AtiSunya newsletter.',
      },
      req
    );
  }

  const existingSubscription = await getExistingNewsletterSubscription(validation.data.email);

  if (existingSubscription?.status === 'subscribed') {
    return json(
      200,
      {
        ok: true,
        alreadySubscribed: true,
        message: 'You are already subscribed to the AtiSunya newsletter.',
      },
      req
    );
  }

  const subscription = {
    id: randomUUID(),
    email: validation.data.email,
    source: validation.data.source,
    status: 'subscribed',
    subscribedAt: new Date().toISOString(),
  };

  await persistNewsletterSubscription(subscription);

  try {
    await sendNewsletterSubscriptionEmail(subscription);
  } catch (error) {
    console.error('Newsletter email delivery failed:', error);
  }

  return json(
    200,
    {
      ok: true,
      message: 'Thank you for subscribing to the AtiSunya newsletter.',
    },
    req
  );
}

async function sendCareerApplicationEmail(application, record) {
  const settings = await readCareersSettings();
  const submittedAt = new Date(record.submittedAt).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const targetEmail = settings.notificationEmail || HR_TO_EMAIL;

  await sendNotificationEmail({
    from: {
      name: 'AtiSunya Careers',
      address: CONTACT_FROM_EMAIL,
    },
    to: targetEmail,
    replyTo: {
      name: sanitizeEmailHeaderValue(application.fullName),
      address: application.email,
    },
    subject: `Career application for ${sanitizeEmailHeaderValue(
      application.appliedPosition || application.roleTitle
    )}`,
    text: buildCareerApplicationEmailText(application, submittedAt),
    html: buildCareerApplicationEmailHtml(application, submittedAt),
    attachments: [
      {
        filename: application.resume.name,
        contentBytes: application.resume.contentBytes,
        contentType: application.resume.contentType,
      },
    ],
  });
}

async function sendCareerApplicationAcknowledgementEmail(application, record) {
  const submittedAt = new Date(record.submittedAt).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  await sendNotificationEmail({
    from: {
      name: 'AtiSunya HR Team',
      address: HR_TO_EMAIL,
    },
    to: application.email,
    subject: `We have received your application for ${sanitizeEmailHeaderValue(
      application.appliedPosition || application.roleTitle
    )}`,
    text: buildCareerApplicationAcknowledgementEmailText(application, record, submittedAt),
    html: buildCareerApplicationAcknowledgementEmailHtml(application, record, submittedAt),
  });
}

async function sendNewsletterSubscriptionEmail(subscription) {
  if (!isEmailSendingConfigured() || !NEWSLETTER_TO_EMAIL || !CONTACT_FROM_EMAIL) {
    return;
  }

  const subscribedAt = new Date(subscription.subscribedAt).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  await sendNotificationEmail({
    from: {
      name: 'AtiSunya Website',
      address: CONTACT_FROM_EMAIL,
    },
    to: NEWSLETTER_TO_EMAIL,
    subject: `New newsletter subscription: ${sanitizeEmailHeaderValue(subscription.email)}`,
    text: buildNewsletterSubscriptionEmailText(subscription, subscribedAt),
    html: buildNewsletterSubscriptionEmailHtml(subscription, subscribedAt),
  });
}

async function safelyNotifyNewsletterSubscribers(label, sendEmail) {
  try {
    const result = await sendEmail();

    if (result?.sent || result?.failed) {
      console.log(
        `Newsletter ${label} notification complete. Sent: ${result.sent}, failed: ${result.failed}.`
      );
    }
  } catch (error) {
    console.error(`Newsletter ${label} notification failed:`, error);
  }
}

async function sendBlogPostNewsletterEmail(post) {
  const url = buildPublicUrl(`/blog/${post.slug}`);

  return sendNewsletterBroadcast({
    subject: `New blog from AtiSunya: ${sanitizeEmailHeaderValue(post.title)}`,
    text: buildBlogPostNewsletterText(post, url),
    html: buildBlogPostNewsletterHtml(post, url),
  });
}

async function sendJobOpeningNewsletterEmail(opening) {
  const url = buildPublicUrl(`/careers/${opening.slug}`);

  return sendNewsletterBroadcast({
    subject: `New job opening at AtiSunya: ${sanitizeEmailHeaderValue(opening.title)}`,
    text: buildJobOpeningNewsletterText(opening, url),
    html: buildJobOpeningNewsletterHtml(opening, url),
  });
}

async function sendNewsletterBroadcast(message) {
  if (!isEmailSendingConfigured() || !CONTACT_FROM_EMAIL) {
    return { sent: 0, failed: 0, skipped: true };
  }

  const subscribers = await readNewsletterSubscribers();
  let sent = 0;
  let failed = 0;

  for (const subscriber of subscribers) {
    try {
      await sendNotificationEmail({
        from: {
          name: 'AtiSunya Newsletter',
          address: CONTACT_FROM_EMAIL,
        },
        to: subscriber.email,
        ...message,
      });
      sent += 1;
    } catch (error) {
      failed += 1;
      console.error(`Newsletter delivery failed for ${subscriber.email}:`, error);
    }
  }

  return { sent, failed, skipped: false };
}

function buildCareerApplicationEmailText(application, submittedAt) {
  return [
    'New career application received',
    '',
    `Name: ${application.fullName}`,
    `Email: ${application.email}`,
    `Phone: ${application.phone}`,
    `Role: ${application.roleTitle}`,
    `Role slug: ${application.roleSlug}`,
    `Applied position: ${application.appliedPosition || 'NA'}`,
    `Submitted at: ${submittedAt}`,
    '',
    'Message:',
    application.message || 'NA',
  ].join('\n');
}

function buildCareerApplicationEmailHtml(application, submittedAt) {
  const rows = [
    ['Name', application.fullName],
    ['Email', application.email],
    ['Phone', application.phone],
    ['Role', application.roleTitle],
    ['Role slug', application.roleSlug],
    ['Applied position', application.appliedPosition || 'NA'],
    ['Submitted at', submittedAt],
  ]
    .map(
      ([label, value]) => `
        <tr>
          <th align="left" style="padding: 8px 12px; border: 1px solid #ddd; background: #f7f7f7;">${escapeHtml(label)}</th>
          <td style="padding: 8px 12px; border: 1px solid #ddd;">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  return `
    <!doctype html>
    <html lang="en">
      <body style="font-family: Arial, sans-serif; color: #222; line-height: 1.5;">
        <h2 style="margin: 0 0 16px;">New career application received</h2>
        <table style="border-collapse: collapse; margin-bottom: 18px;">
          ${rows}
        </table>
        <p style="margin: 0 0 8px;"><strong>Message</strong></p>
        <div style="white-space: pre-wrap; border: 1px solid #ddd; padding: 12px;">${escapeHtml(
          application.message || 'NA'
        )}</div>
      </body>
    </html>`;
}

function buildCareerApplicationAcknowledgementEmailText(application, record, submittedAt) {
  const position = application.appliedPosition || application.roleTitle;

  return [
    `Hello ${application.fullName},`,
    '',
    `We have received your application for ${position}. Your resume is with our HR team.`,
    '',
    'YOUR APPLICATION',
    `  Position    ${position}`,
    `  Resume      ${record.resumeFileName}`,
    `  Submitted   ${submittedAt}`,
    '',
    'WHAT HAPPENS NEXT',
    '  1. Our HR team reviews your profile against the role requirements.',
    '  2. If your experience is a match, we contact you to schedule a first conversation.',
    '  3. If this role is not the right fit, we keep your profile on file for future openings.',
    '',
    'COMPLETE YOUR CANDIDATE PROFILE',
    'A few extra details help us review your application faster. It takes about three minutes:',
    CAREERS_PROFILE_FORM_URL,
    '',
    `Questions about your application? Reply to this email or write to ${HR_TO_EMAIL}.`,
    '',
    `For more information about AtiSunya, follow us on LinkedIn: ${COMPANY_LINKEDIN_URL}`,
    '',
    '--',
    'AtiSunya HR Team',
    PUBLIC_SITE_URL,
  ].join('\n');
}

function buildCareerApplicationAcknowledgementEmailHtml(application, record, submittedAt) {
  const position = application.appliedPosition || application.roleTitle;
  const firstName = application.fullName.trim().split(/\s+/)[0] || application.fullName;
  const fontStack =
    "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif";

  const summaryRows = [
    ['Position', position],
    ['Resume', record.resumeFileName],
    ['Submitted', submittedAt],
  ]
    .map(
      ([label, value], index) => `
                  <tr>
                    <td style="padding: ${
                      index === 0 ? '0' : '10px'
                    } 16px 0 0; font-family: ${fontStack}; font-size: 11px; letter-spacing: 0.8px; text-transform: uppercase; color: #6b7280; white-space: nowrap; vertical-align: top;">${escapeHtml(
        label
      )}</td>
                    <td style="padding: ${
                      index === 0 ? '0' : '10px'
                    } 0 0 0; font-family: ${fontStack}; font-size: 15px; color: #111827; font-weight: 600; vertical-align: top;">${escapeHtml(
        value
      )}</td>
                  </tr>`
    )
    .join('');

  const steps = [
    'Our HR team reviews your profile against the role requirements.',
    'If your experience is a match, we contact you to schedule a first conversation.',
    'If this role is not the right fit, we keep your profile on file for future openings.',
  ]
    .map(
      (step, index) => `
                  <tr>
                    <td width="28" style="padding: ${
                      index === 0 ? '0' : '12px'
                    } 12px 0 0; font-family: ${fontStack}; font-size: 15px; font-weight: 700; color: #0f52ba; vertical-align: top; line-height: 1.6;">${
        index + 1
      }</td>
                    <td style="padding: ${
                      index === 0 ? '0' : '12px'
                    } 0 0 0; font-family: ${fontStack}; font-size: 15px; color: #4b5563; line-height: 1.6; vertical-align: top;">${escapeHtml(
        step
      )}</td>
                  </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>We have received your application</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: #eef1f7;">
    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0;">Your application for ${escapeHtml(
      position
    )} is with our HR team.</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #eef1f7;">
      <tr>
        <td align="center" style="padding: 32px 12px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width: 600px; max-width: 100%; background-color: #ffffff; border: 1px solid #dfe3ec;">
            <tr>
              <td bgcolor="#0f52ba" style="padding: 22px 40px; background-color: #0f52ba;">
                <img src="${escapeHtml(
                  COMPANY_LOGO_URL
                )}" alt="AtiSunya" height="30" style="height: 30px; width: auto; border: 0; display: block; color: #ffffff; font-family: ${fontStack}; font-size: 20px; font-weight: 600; letter-spacing: 1.5px;" />
              </td>
            </tr>
            <tr>
              <td style="padding: 36px 40px 0 40px;">
                <p style="margin: 0 0 10px; font-family: ${fontStack}; font-size: 11px; font-weight: 700; letter-spacing: 1.4px; text-transform: uppercase; color: #0f52ba;">Application received</p>
                <h1 style="margin: 0 0 16px; font-family: ${fontStack}; font-size: 25px; line-height: 1.3; font-weight: 600; color: #111827;">Thank you, ${escapeHtml(
    firstName
  )}.</h1>
                <p style="margin: 0 0 28px; font-family: ${fontStack}; font-size: 15px; line-height: 1.65; color: #4b5563;">We have received your application for <strong style="color: #111827;">${escapeHtml(
    position
  )}</strong>, and your resume is now with our HR team.</p>
              </td>
            </tr>
            <tr>
              <td style="padding: 0 40px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #f4f7fd; border-left: 3px solid #0f52ba;">
                  <tr>
                    <td style="padding: 22px 24px;">
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">${summaryRows}
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding: 32px 40px 0 40px;">
                <p style="margin: 0 0 16px; font-family: ${fontStack}; font-size: 12px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; color: #111827;">What happens next</p>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${steps}
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding: 32px 40px 0 40px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top: 1px solid #eef1f7;">
                  <tr>
                    <td style="padding-top: 28px;">
                      <p style="margin: 0 0 8px; font-family: ${fontStack}; font-size: 17px; font-weight: 600; color: #111827;">Complete your candidate profile</p>
                      <p style="margin: 0 0 20px; font-family: ${fontStack}; font-size: 15px; line-height: 1.65; color: #4b5563;">A few extra details help us review your application faster. It takes about three minutes.</p>
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td bgcolor="#0f52ba" style="background-color: #0f52ba;">
                            <a href="${escapeHtml(
                              CAREERS_PROFILE_FORM_URL
                            )}" style="display: inline-block; padding: 14px 28px; font-family: ${fontStack}; font-size: 15px; font-weight: 600; color: #ffffff; text-decoration: none;">Open the profile form</a>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding: 32px 40px 36px 40px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top: 1px solid #eef1f7;">
                  <tr>
                    <td style="padding-top: 24px; font-family: ${fontStack}; font-size: 14px; line-height: 1.65; color: #4b5563;">
                      Questions about your application? Reply to this email or write to <a href="mailto:${escapeHtml(
                        HR_TO_EMAIL
                      )}" style="color: #0f52ba; text-decoration: none; font-weight: 600;">${escapeHtml(
    HR_TO_EMAIL
  )}</a>.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding: 24px 40px 0 40px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top: 1px solid #eef1f7;">
                  <tr>
                    <td style="padding-top: 24px; font-family: ${fontStack}; font-size: 14px; line-height: 1.65; color: #4b5563;">
                      For more information about AtiSunya, follow us on <a href="${escapeHtml(
                        COMPANY_LINKEDIN_URL
                      )}" style="color: #0f52ba; text-decoration: none; font-weight: 600;">LinkedIn</a>.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding: 24px 40px; background-color: #f7f9fc; border-top: 1px solid #eef1f7;">
                <p style="margin: 0 0 6px; font-family: ${fontStack}; font-size: 14px; font-weight: 600; color: #111827;">AtiSunya HR Team</p>
                <p style="margin: 0; font-family: ${fontStack}; font-size: 13px; color: #6b7280;">
                  <a href="${escapeHtml(
                    PUBLIC_SITE_URL
                  )}" style="color: #0f52ba; text-decoration: none;">${escapeHtml(
    PUBLIC_SITE_URL.replace(/^https?:\/\//, '')
  )}</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function buildNewsletterSubscriptionEmailText(subscription, subscribedAt) {
  return [
    'New newsletter subscription',
    '',
    `Email: ${subscription.email}`,
    `Source: ${subscription.source}`,
    `Subscribed at: ${subscribedAt}`,
  ].join('\n');
}

function buildNewsletterSubscriptionEmailHtml(subscription, subscribedAt) {
  const rows = [
    ['Email', subscription.email],
    ['Source', subscription.source],
    ['Subscribed at', subscribedAt],
  ]
    .map(
      ([label, value]) => `
        <tr>
          <th align="left" style="padding: 8px 12px; border: 1px solid #ddd; background: #f7f7f7;">${escapeHtml(label)}</th>
          <td style="padding: 8px 12px; border: 1px solid #ddd;">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  return `
    <!doctype html>
    <html lang="en">
      <body style="font-family: Arial, sans-serif; color: #222; line-height: 1.5;">
        <h2 style="margin: 0 0 16px;">New newsletter subscription</h2>
        <table style="border-collapse: collapse;">${rows}</table>
      </body>
    </html>`;
}

function validateNewsletterPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Request body is required.' };
  }

  const email = getObjectString(data, 'email').toLowerCase();
  const source = getObjectString(data, 'source') || 'website-footer';
  const website = getObjectString(data, 'website');

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'A valid email address is required.' };
  }

  return {
    ok: true,
    data: {
      email,
      source,
      isBotSubmission: Boolean(website),
    },
  };
}

function validateCareerOpeningPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Request body is required.' };
  }

  const title = getObjectString(data, 'title');
  const slug = sanitizeSlug(getObjectString(data, 'slug') || title);
  const type = getObjectString(data, 'type');
  const location = getObjectString(data, 'location');
  const department = getObjectString(data, 'department');
  const experience = getObjectString(data, 'experience');
  const description = getObjectString(data, 'description');
  const fullDescription = getObjectString(data, 'fullDescription');
  const responsibilities = normalizeStringArray(data.responsibilities);
  const requirements = normalizeStringArray(data.requirements);
  const status = getObjectString(data, 'status') === 'draft' ? 'draft' : 'active';
  const featured = Boolean(data.featured);
  const postedAt = getObjectString(data, 'postedAt');
  const linkedinUrl = getObjectString(data, 'linkedinUrl');

  if (!title || !slug || !type || !location || !department || !experience) {
    return { ok: false, error: 'All job overview fields are required.' };
  }

  if (!fullDescription) {
    return { ok: false, error: 'Job full description is required.' };
  }

  if (!responsibilities.length || !requirements.length) {
    return { ok: false, error: 'Responsibilities and requirements are required.' };
  }

  if (postedAt && Number.isNaN(new Date(postedAt).getTime())) {
    return { ok: false, error: 'Posted date must be a valid date and time.' };
  }

  if (linkedinUrl && !/^https:\/\/([\w-]+\.)?linkedin\.com\//i.test(linkedinUrl)) {
    return { ok: false, error: 'LinkedIn job URL must be a valid linkedin.com link.' };
  }

  return {
    ok: true,
    data: {
      slug,
      title,
      type,
      location,
      department,
      experience,
      description,
      fullDescription,
      responsibilities,
      requirements,
      status,
      featured,
      postedAt: postedAt ? new Date(postedAt).toISOString() : '',
      linkedinUrl,
    },
  };
}

function validateCareerApplicationStatusPayload(data) {
  const status = getObjectString(data, 'status');
  const allowedStatuses = new Set(['new', 'reviewed', 'contacted', 'archived']);

  if (!allowedStatuses.has(status)) {
    return { ok: false, error: 'A valid application status is required.' };
  }

  return {
    ok: true,
    data: {
      status,
    },
  };
}

function validateCareersSettingsPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Settings payload is required.' };
  }

  const careersPageTitle = getObjectString(data, 'careersPageTitle');
  const careersPageSubtitle = getObjectString(data, 'careersPageSubtitle');
  const generalCtaTitle = getObjectString(data, 'generalCtaTitle');
  const generalCtaDescription = getObjectString(data, 'generalCtaDescription');
  const notificationEmail = getObjectString(data, 'notificationEmail');

  if (!careersPageTitle || !careersPageSubtitle || !generalCtaTitle || !generalCtaDescription) {
    return { ok: false, error: 'All careers settings fields are required.' };
  }

  if (!notificationEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notificationEmail)) {
    return { ok: false, error: 'A valid notification email is required.' };
  }

  return {
    ok: true,
    data: {
      careersPageTitle,
      careersPageSubtitle,
      generalCtaTitle,
      generalCtaDescription,
      notificationEmail,
    },
  };
}

async function validateCareerApplicationPayload(data) {
  const fullName = getFormString(data, 'fullName');
  const email = getFormString(data, 'email').toLowerCase();
  const phone = getFormString(data, 'phone');
  const roleTitle = getFormString(data, 'roleTitle');
  const roleSlug = getFormString(data, 'roleSlug');
  const appliedPosition = getFormString(data, 'appliedPosition');
  const message = getFormString(data, 'message');
  const resumeFile = data.get('resume');

  if (!fullName) {
    return { ok: false, error: 'Full name is required.' };
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'A valid email address is required.' };
  }

  if (!phone) {
    return { ok: false, error: 'Phone number is required.' };
  }

  if (!roleTitle) {
    return { ok: false, error: 'Role title is required.' };
  }

  if (!roleSlug) {
    return { ok: false, error: 'Role slug is required.' };
  }

  if (roleSlug === 'general-application' && !appliedPosition) {
    return { ok: false, error: 'Please enter the position you want to apply for.' };
  }

  if (!isUploadedFile(resumeFile)) {
    return { ok: false, error: 'Resume/CV is required.' };
  }

  const maxResumeBytes = 10 * 1024 * 1024;

  if (resumeFile.size > maxResumeBytes) {
    return { ok: false, error: 'Resume must be 10 MB or smaller.' };
  }

  return {
    ok: true,
    data: {
      fullName,
      email,
      phone,
      roleTitle,
      roleSlug,
      appliedPosition,
      message,
      resume: {
        name: sanitizeAttachmentName(resumeFile.name || 'resume'),
        contentType: resumeFile.type || 'application/octet-stream',
        contentBytes: Buffer.from(await resumeFile.arrayBuffer()).toString('base64'),
      },
    },
  };
}

function validateBlogPostPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Request body is required.' };
  }

  const title = getObjectString(data, 'title');
  const slug = sanitizeSlug(getObjectString(data, 'slug') || title);
  const excerpt = getObjectString(data, 'excerpt');
  const content = getObjectString(data, 'content');
  const category = getObjectString(data, 'category');
  const authorName = getObjectString(data, 'authorName');
  const imageUrl = getObjectString(data, 'imageUrl');
  const imagePublicId = getObjectString(data, 'imagePublicId');
  const seoTitle = getObjectString(data, 'seoTitle');
  const seoDescription = getObjectString(data, 'seoDescription');
  const status = getObjectString(data, 'status') === 'draft' ? 'draft' : 'published';
  const featured = Boolean(data.featured);
  const tags = normalizeStringArray(data.tags);

  if (!title || !slug || !excerpt || !content || !category || !authorName || !imageUrl) {
    return { ok: false, error: 'All required blog post fields must be filled in.' };
  }

  return {
    ok: true,
    data: {
      slug,
      title,
      excerpt,
      content,
      category,
      tags,
      authorName,
      imageUrl,
      imagePublicId,
      seoTitle,
      seoDescription,
      status,
      featured,
    },
  };
}

function validateBlogCommentPayload(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Request body is required.' };
  }

  const firstName = getObjectString(data, 'firstName');
  const lastName = getObjectString(data, 'lastName');
  const email = getObjectString(data, 'email').toLowerCase();
  const phone = getObjectString(data, 'phone');
  const message = getObjectString(data, 'message');
  const website = getObjectString(data, 'website');

  if (website) {
    return { ok: false, error: 'Invalid comment submission.' };
  }

  if (!firstName || !lastName) {
    return { ok: false, error: 'First and last name are required.' };
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'A valid email address is required.' };
  }

  if (!message) {
    return { ok: false, error: 'Comment is required.' };
  }

  if (message.length > 2000) {
    return { ok: false, error: 'Comment must be 2000 characters or fewer.' };
  }

  return {
    ok: true,
    data: {
      firstName: firstName.slice(0, 80),
      lastName: lastName.slice(0, 80),
      email: email.slice(0, 254),
      phone: phone.slice(0, 40),
      message: message.slice(0, 2000),
    },
  };
}

function buildBlogPostNewsletterText(post, url) {
  return [
    'New blog post from AtiSunya',
    '',
    post.title,
    '',
    post.excerpt,
    '',
    `Read more: ${url}`,
  ].join('\n');
}

function buildBlogPostNewsletterHtml(post, url) {
  return buildNewsletterAnnouncementHtml({
    eyebrow: 'New Blog Post',
    title: post.title,
    description: post.excerpt,
    ctaLabel: 'Read the blog',
    url,
  });
}

function buildJobOpeningNewsletterText(opening, url) {
  return [
    'New job opening at AtiSunya',
    '',
    opening.title,
    '',
    `${opening.department} | ${opening.location} | ${opening.experience}`,
    '',
    opening.description,
    '',
    `View role: ${url}`,
  ].join('\n');
}

function buildJobOpeningNewsletterHtml(opening, url) {
  return buildNewsletterAnnouncementHtml({
    eyebrow: 'New Job Opening',
    title: opening.title,
    description: opening.description,
    details: [opening.department, opening.location, opening.experience].filter(Boolean).join(' | '),
    ctaLabel: 'View role',
    url,
  });
}

function buildNewsletterAnnouncementHtml({ eyebrow, title, description, details = '', ctaLabel, url }) {
  return `
    <!doctype html>
    <html lang="en">
      <body style="margin: 0; font-family: Arial, sans-serif; color: #222; line-height: 1.5; background: #f5f7fb;">
        <div style="max-width: 640px; margin: 0 auto; padding: 28px 16px;">
          <div style="background: #ffffff; border: 1px solid #e6e8ef; padding: 28px;">
            <p style="margin: 0 0 10px; color: #0f52ba; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em;">${escapeHtml(
              eyebrow
            )}</p>
            <h1 style="margin: 0 0 14px; font-size: 26px; line-height: 1.25; color: #111827;">${escapeHtml(
              title
            )}</h1>
            ${
              details
                ? `<p style="margin: 0 0 16px; color: #4b5563; font-weight: 700;">${escapeHtml(
                    details
                  )}</p>`
                : ''
            }
            <p style="margin: 0 0 24px; color: #374151;">${escapeHtml(description)}</p>
            <a href="${escapeHtml(
              url
            )}" style="display: inline-block; background: #0f52ba; color: #ffffff; text-decoration: none; padding: 12px 18px; font-weight: 700;">${escapeHtml(
              ctaLabel
            )}</a>
            <p style="margin: 24px 0 0; color: #6b7280; font-size: 13px;">You are receiving this because you subscribed to the AtiSunya newsletter.</p>
          </div>
        </div>
      </body>
    </html>`;
}

function getObjectString(data, key) {
  const value = data?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeStringArray(value) {
  return Array.isArray(value)
    ? value
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean)
    : [];
}

function sanitizeSlug(value) {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

function getFormString(formData, key) {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function isUploadedFile(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof value.arrayBuffer === 'function' &&
      typeof value.size === 'number' &&
      value.size > 0
  );
}

function sanitizeAttachmentName(value) {
  return String(value).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'attachment';
}

function validateAdminRequest(req, scope = 'careers') {
  const authorization = req.headers.get('authorization') || '';
  const tokenFromHeader = req.headers.get('x-admin-token') || '';
  const bearerToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length).trim()
    : '';
  const token = bearerToken || tokenFromHeader.trim();
  const expectedToken = scope === 'blog' ? BLOG_ADMIN_TOKEN : CAREERS_ADMIN_TOKEN;
  const label = scope === 'blog' ? 'blog' : 'careers';

  if (!token || !expectedToken || token !== expectedToken) {
    return json(401, { error: `Unauthorized ${label} CMS request.` }, req);
  }

  return null;
}

async function readCareerOpenings() {
  return readCollectionArray('careerOpenings', careerOpeningsFile, []);
}

async function writeCareerOpenings(openings) {
  await replaceCollectionArray('careerOpenings', careerOpeningsFile, openings);
}

async function saveCareerOpening(opening, fallbackOpenings) {
  const collection = await getCollection('careerOpenings');

  if (collection) {
    await collection.replaceOne({ id: opening.id }, opening, { upsert: true });
    return;
  }

  await writeCareerOpenings(fallbackOpenings);
}

async function deleteCareerOpening(openingId, fallbackOpenings) {
  const collection = await getCollection('careerOpenings');

  if (collection) {
    await collection.deleteOne({ id: openingId });
    return;
  }

  await writeCareerOpenings(fallbackOpenings);
}

async function readCareerApplications() {
  return readCollectionArray('careerApplications', careerApplicationsFile, []);
}

async function writeCareerApplications(applications) {
  await replaceCollectionArray('careerApplications', careerApplicationsFile, applications);
}

async function saveCareerApplication(application, fallbackApplications) {
  const collection = await getCollection('careerApplications');

  if (collection) {
    await collection.replaceOne({ id: application.id }, application, { upsert: true });
    return;
  }

  await writeCareerApplications(fallbackApplications);
}

async function persistCareerApplicationRecord(application) {
  const applications = await readCareerApplications();
  const now = new Date().toISOString();
  const record = {
    id: randomUUID(),
    fullName: application.fullName,
    email: application.email,
    phone: application.phone,
    roleTitle: application.roleTitle,
    roleSlug: application.roleSlug,
    appliedPosition: application.appliedPosition,
    message: application.message,
    resumeFileName: application.resume.name,
    resumeContentType: application.resume.contentType,
    status: 'new',
    submittedAt: now,
    updatedAt: now,
  };

  await saveCareerApplication(record, [record, ...applications]);
  return record;
}

async function readCareersSettings() {
  return {
    ...DEFAULT_CAREERS_SETTINGS,
    ...(await readCollectionObject('careersSettings', careersSettingsFile, DEFAULT_CAREERS_SETTINGS)),
  };
}

async function writeCareersSettings(settings) {
  await writeCollectionObject('careersSettings', careersSettingsFile, settings);
}

async function readBlogPosts() {
  return readCollectionArray('blogPosts', blogPostsFile, []);
}

async function writeBlogPosts(posts) {
  await replaceCollectionArray('blogPosts', blogPostsFile, posts);
}

async function saveBlogPost(post, fallbackPosts) {
  const collection = await getCollection('blogPosts');

  if (collection) {
    await collection.replaceOne({ id: post.id }, post, { upsert: true });
    return;
  }

  await writeBlogPosts(fallbackPosts);
}

async function deleteBlogPost(postId, fallbackPosts) {
  const collection = await getCollection('blogPosts');

  if (collection) {
    await collection.deleteOne({ id: postId });
    return;
  }

  await writeBlogPosts(fallbackPosts);
}

async function readBlogComments() {
  return readCollectionArray('blogComments', blogCommentsFile, []);
}

async function writeBlogComments(comments) {
  await replaceCollectionArray('blogComments', blogCommentsFile, comments);
}

async function saveBlogComment(comment, fallbackComments) {
  const collection = await getCollection('blogComments');

  if (collection) {
    await collection.replaceOne({ id: comment.id }, comment, { upsert: true });
    return;
  }

  await writeBlogComments(fallbackComments);
}

function readJsonArrayFile(filePath, fallback) {
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));

    if (!Array.isArray(parsed)) {
      throw new Error('Expected an array.');
    }

    return parsed;
  } catch (error) {
    console.error(`Unable to read ${filePath}, restoring fallback array:`, error);
    writeJsonFile(filePath, fallback);
    return fallback;
  }
}

function readJsonObjectFile(filePath, fallback) {
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected an object.');
    }

    return parsed;
  } catch (error) {
    console.error(`Unable to read ${filePath}, restoring fallback object:`, error);
    writeJsonFile(filePath, fallback);
    return fallback;
  }
}

function writeJsonFile(filePath, data) {
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

async function persistContactSubmission(contact) {
  const now = new Date().toISOString();
  const record = {
    id: randomUUID(),
    ...contact,
    status: 'received',
    submittedAt: now,
    updatedAt: now,
  };
  const collection = await getCollection('contactSubmissions');

  if (collection) {
    await collection.insertOne(record);
  }

  return record;
}

async function updateContactSubmissionStatus(id, status, errorMessage = '') {
  const collection = await getCollection('contactSubmissions');

  if (!collection) {
    return;
  }

  await collection.updateOne(
    { id },
    {
      $set: {
        status,
        errorMessage,
        updatedAt: new Date().toISOString(),
      },
    }
  );
}

async function getExistingNewsletterSubscription(email) {
  const collection = await getCollection('newsletterSubscriptions');

  if (collection) {
    return withoutMongoId(
      await collection.findOne(
        { email },
        { projection: { _id: 0 }, sort: { subscribedAt: -1 } }
      )
    );
  }

  if (!existsSync(newsletterStoreFile)) {
    return null;
  }

  const records = readFileSync(newsletterStoreFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean);

  for (let index = records.length - 1; index >= 0; index -= 1) {
    try {
      const record = JSON.parse(records[index]);

      if (record?.email === email) {
        return record;
      }
    } catch {
      continue;
    }
  }

  return null;
}

async function readNewsletterSubscribers() {
  const collection = await getCollection('newsletterSubscriptions');

  if (collection) {
    const subscribers = await collection
      .find(
        { status: 'subscribed' },
        { projection: { _id: 0, email: 1, status: 1, subscribedAt: 1 } }
      )
      .toArray();

    return normalizeNewsletterSubscribers(subscribers);
  }

  if (!existsSync(newsletterStoreFile)) {
    return [];
  }

  const latestByEmail = new Map();
  const records = readFileSync(newsletterStoreFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean);

  for (const record of records) {
    try {
      const subscription = JSON.parse(record);
      const email = typeof subscription?.email === 'string' ? subscription.email.toLowerCase() : '';

      if (email) {
        latestByEmail.set(email, {
          ...subscription,
          email,
        });
      }
    } catch {
      continue;
    }
  }

  return normalizeNewsletterSubscribers([...latestByEmail.values()]);
}

function normalizeNewsletterSubscribers(subscribers) {
  const uniqueEmails = new Set();

  return subscribers
    .map((subscriber) => ({
      ...subscriber,
      email: typeof subscriber?.email === 'string' ? subscriber.email.trim().toLowerCase() : '',
    }))
    .filter((subscriber) => {
      if (
        subscriber.status !== 'subscribed' ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subscriber.email) ||
        uniqueEmails.has(subscriber.email)
      ) {
        return false;
      }

      uniqueEmails.add(subscriber.email);
      return true;
    });
}

async function persistNewsletterSubscription(subscription) {
  const collection = await getCollection('newsletterSubscriptions');

  if (collection) {
    await collection.updateOne(
      { email: subscription.email },
      { $set: subscription },
      { upsert: true }
    );
    return;
  }

  appendFileSync(newsletterStoreFile, `${JSON.stringify(subscription)}\n`, 'utf8');
}

async function uploadBlogImageToCloudinary(imageFile) {
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new Error(
      'Cloudinary is not fully configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.'
    );
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signCloudinaryParams({
    folder: CLOUDINARY_FOLDER,
    timestamp,
  });
  const formData = new FormData();
  const imageBuffer = Buffer.from(await imageFile.arrayBuffer());
  const imageBlob = new Blob([imageBuffer], {
    type: imageFile.type || 'application/octet-stream',
  });

  formData.set('file', imageBlob, sanitizeAttachmentName(imageFile.name || 'blog-image'));
  formData.set('api_key', CLOUDINARY_API_KEY);
  formData.set('timestamp', String(timestamp));
  formData.set('folder', CLOUDINARY_FOLDER);
  formData.set('signature', signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`,
    {
      method: 'POST',
      body: formData,
    }
  );
  const result = await response.json().catch(() => null);

  if (!response.ok || !result?.secure_url) {
    throw new Error(result?.error?.message || 'Cloudinary upload failed.');
  }

  return {
    url: result.secure_url,
    publicId: result.public_id || '',
    width: result.width || null,
    height: result.height || null,
  };
}

function signCloudinaryParams(params) {
  const payload = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');

  return createHash('sha1')
    .update(`${payload}${CLOUDINARY_API_SECRET}`)
    .digest('hex');
}

function buildAllowedCorsHeaders(requestHeaders) {
  const defaults = [
    'Content-Type',
    'Authorization',
    'X-Admin-Token',
    'X-Razorpay-Signature',
  ];
  const normalizedHeaders = new Map(
    defaults.map((header) => [header.toLowerCase(), header])
  );

  if (requestHeaders) {
    requestHeaders
      .split(',')
      .map((header) => header.trim())
      .filter(Boolean)
      .forEach((header) => {
        const normalizedHeader = header.toLowerCase();

        if (!normalizedHeaders.has(normalizedHeader)) {
          normalizedHeaders.set(normalizedHeader, header);
        }
      });
  }

  return Array.from(normalizedHeaders.values()).join(', ');
}

function ensureJsonFile(filePath, defaultValue) {
  if (!existsSync(filePath)) {
    writeJsonFile(filePath, defaultValue);
  }
}

function normalizeDataDir(value) {
  const normalized = normalizeString(value);

  if (!normalized) {
    return join(__dirname, 'data');
  }

  return isAbsolute(normalized) ? normalized : join(__dirname, normalized);
}

