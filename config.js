// Reads the .env file once and exposes the settings in one place.
require('dotenv').config();

const config = {
  port: Number(process.env.PORT) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  jwtSecret: process.env.JWT_SECRET || '',
  authRateLimit: Number(process.env.AUTH_RATE_LIMIT) || 30,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'skillswapping',
  },
  payment: {
    amount: Number(process.env.PAYMENT_AMOUNT) || 100,
    currency: process.env.PAYMENT_CURRENCY || 'EGP',
    receivers: {
      fawry: process.env.PAY_FAWRY || '',
      vodafone: process.env.PAY_VODAFONE || '',
      etisalat: process.env.PAY_ETISALAT || '',
      instapay: process.env.PAY_INSTAPAY || '',
    },
  },
  admin: {
    email: process.env.ADMIN_EMAIL || 'admin@skillswapping.com',
    password: process.env.ADMIN_PASSWORD || 'Admin@12345',
  },
};

if (!config.jwtSecret || config.jwtSecret.startsWith('change-me')) {
  console.warn('[warning] JWT_SECRET is missing or still the example value. Set a long random text in .env before going live.');
  if (!config.jwtSecret) config.jwtSecret = 'dev-only-secret';
}

module.exports = config;
