const config = require('./config');
const db = require('./db');
const app = require('./app');

(async () => {
  try {
    await db.query('SELECT 1'); // fail early with a clear message if MySQL is not running
  } catch (err) {
    console.error('\nCould not connect to MySQL: ' + err.message);
    console.error('1) Start MySQL in the XAMPP control panel.  2) Check DB_* values in .env.  3) Run "npm run setup-db".\n');
    process.exit(1);
  }
  app.listen(config.port, () => console.log(`Skill Swapping API running on http://localhost:${config.port}`));
})();
