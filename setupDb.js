// "npm run setup-db" - creates the database and tables from database/schema.sql.
// (Same thing as importing the file in phpMyAdmin, just from the terminal.)
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('./config');

(async () => {
  const conn = await mysql.createConnection({
    host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password,
    multipleStatements: true, charset: 'utf8mb4',
  });
  const sql = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8');
  await conn.query(sql);
  // Upgrade an older database: payments now say what they unlock (swap / live). Safe to run again.
  for (const stmt of [
    "ALTER TABLE payments ADD COLUMN purpose ENUM('registration','swap','live') NOT NULL DEFAULT 'registration' AFTER user_id",
    'ALTER TABLE payments ADD COLUMN ref_id INT UNSIGNED NULL AFTER purpose',
  ]) {
    try { await conn.query(stmt); } catch (e) { if (e.errno !== 1060) throw e; } // 1060 = column already exists
  }
  await conn.end();
  console.log('Database "skillswapping" is ready.');
})().catch((err) => {
  console.error('Setup failed: ' + err.message);
  console.error('Is MySQL running in XAMPP? Are DB_USER / DB_PASSWORD in .env correct?');
  process.exit(1);
});
