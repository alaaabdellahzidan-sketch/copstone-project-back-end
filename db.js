// One shared MySQL connection pool. Use:  const [rows] = await db.query('SELECT ...', [params]);
const mysql = require('mysql2/promise');
const config = require('./config');

const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  timezone: 'Z', // read/write dates as UTC
});

// Make MySQL itself use UTC too, so NOW() and CURRENT_TIMESTAMP match the dates we send.
pool.pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));

module.exports = pool;
