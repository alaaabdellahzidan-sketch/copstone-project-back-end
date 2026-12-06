// Builds the Express app (kept separate from server.js so it is easy to test).
const express = require('express');
const cors = require('cors');
const path = require('path');
const config = require('./config');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();

app.use(cors({ origin: config.clientUrl.split(','), credentials: false }));
app.use(express.json({ limit: '100kb' }));

// Profile photos are public. Payment screenshots are NOT served here (only the admin route can send them).
app.use('/uploads/photos', express.static(path.join(__dirname, '..', 'uploads', 'photos')));

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/payment', require('./routes/payment'));
app.use('/api/users', require('./routes/users'));
app.use('/api/courses', require('./routes/courses'));
app.use('/api/swap', require('./routes/swap'));
app.use('/api/live', require('./routes/live'));
app.use('/api/exam', require('./routes/exam'));
app.use('/api/admin', require('./routes/admin'));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
