require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { User, Form, Response } = require('./models');
const { generateForm } = require('./ai');

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';

app.use(cors({ origin: process.env.CLIENT_ORIGIN || '*' }));
app.use(express.json({ limit: '2mb' }));

/* ---------- AUTH ---------- */
function signToken(user) {
  return jwt.sign({ id: user._id.toString(), email: user.email }, JWT_SECRET, { expiresIn: '7d' });
}
function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try { req.userId = jwt.verify(token, JWT_SECRET).id; next(); }
  catch { res.status(401).json({ error: 'Invalid or expired token' }); }
}

app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) return res.status(400).json({ error: 'Name, email and password are required' });
    if (password.length < 6)            return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (await User.findOne({ email: email.toLowerCase() }))
      return res.status(409).json({ error: 'An account with this email already exists' });

    const hash = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email: email.toLowerCase(), password: hash });
    res.status(201).json({ token: signToken(user), user: user.toJSON() });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user || !(await bcrypt.compare(password, user.password)))
      return res.status(401).json({ error: 'Invalid email or password' });
    res.json({ token: signToken(user), user: user.toJSON() });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

app.get('/api/auth/me', auth, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user: user.toJSON() });
});

/* ---------- AI ---------- */
app.post('/api/ai/generate', auth, async (req, res) => {
  const { prompt } = req.body || {};
  if (!prompt || !String(prompt).trim()) {
    return res.status(400).json({ error: 'prompt is required' });
  }
  try {
    const form = await generateForm(String(prompt).trim());
    res.json(form);
  } catch (e) {
    console.error('AI generation failed:', e.message);
    res.status(502).json({ error: e.message || 'AI generation failed' });
  }
});

/* ---------- PUBLIC FORM ---------- */
app.get('/api/forms/public/:id', async (req, res) => {
  try {
    const form = await Form.findById(req.params.id);
    if (!form || !form.published) return res.status(404).json({ error: 'Form not found' });
    res.json(form);
  } catch { res.status(404).json({ error: 'Form not found' }); }
});

/* ---------- FORMS ---------- */
app.get('/api/forms', auth, async (req, res) => {
  const forms = await Form.find({ owner: req.userId }).sort({ updatedAt: -1 });
  const ids = forms.map(f => f._id);
  const counts = ids.length ? await Response.aggregate([
    { $match: { formId: { $in: ids } } },
    { $group: { _id: '$formId', count: { $sum: 1 } } }
  ]) : [];
  const countMap = Object.fromEntries(counts.map(c => [c._id.toString(), c.count]));
  res.json(forms.map(f => ({ ...f.toJSON(), responseCount: countMap[f._id.toString()] || 0 })));
});

app.get('/api/forms/:id', auth, async (req, res) => {
  try {
    const form = await Form.findOne({ _id: req.params.id, owner: req.userId });
    if (!form) return res.status(404).json({ error: 'Form not found' });
    res.json(form);
  } catch { res.status(404).json({ error: 'Form not found' }); }
});

app.post('/api/forms', auth, async (req, res) => {
  const { title, description, submitText, successMessage, fields, theme } = req.body || {};
  const form = await Form.create({
    owner: req.userId,
    title: title || 'Untitled form',
    description: description || '',
    submitText: submitText || 'Submit',
    successMessage: successMessage || 'Thank you — your response has been recorded.',
    fields: fields || [],
    theme: theme || {}
  });
  res.status(201).json({ ...form.toJSON(), responseCount: 0 });
});

app.put('/api/forms/:id', auth, async (req, res) => {
  const allowed = ['title', 'description', 'submitText', 'successMessage', 'fields', 'theme', 'published'];
  const updates = {};
  allowed.forEach(k => { if (req.body && req.body[k] !== undefined) updates[k] = req.body[k]; });
  try {
    const form = await Form.findOneAndUpdate(
      { _id: req.params.id, owner: req.userId }, updates, { new: true }
    );
    if (!form) return res.status(404).json({ error: 'Form not found' });
    res.json(form);
  } catch { res.status(404).json({ error: 'Form not found' }); }
});

app.delete('/api/forms/:id', auth, async (req, res) => {
  const form = await Form.findOneAndDelete({ _id: req.params.id, owner: req.userId });
  if (!form) return res.status(404).json({ error: 'Form not found' });
  await Response.deleteMany({ formId: form._id });
  res.json({ ok: true });
});

/* ---------- RESPONSES ---------- */
app.get('/api/responses', auth, async (req, res) => {
  const { formId } = req.query;
  if (!formId) return res.status(400).json({ error: 'formId query parameter is required' });
  const form = await Form.findOne({ _id: formId, owner: req.userId });
  if (!form) return res.status(404).json({ error: 'Form not found' });
  const responses = await Response.find({ formId }).sort({ submittedAt: -1 });
  res.json(responses);
});

app.post('/api/responses', async (req, res) => {
  try {
    const { formId, values } = req.body || {};
    if (!formId || !values) return res.status(400).json({ error: 'formId and values are required' });
    const form = await Form.findById(formId);
    if (!form || !form.published) return res.status(404).json({ error: 'Form not found or not published' });
    const response = await Response.create({ formId, values, ip: req.ip });
    res.status(201).json(response);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Server error' }); }
});

app.delete('/api/responses/:id', auth, async (req, res) => {
  try {
    const response = await Response.findById(req.params.id);
    if (!response) return res.status(404).json({ error: 'Response not found' });
    const form = await Form.findOne({ _id: response.formId, owner: req.userId });
    if (!form) return res.status(403).json({ error: 'Not authorised' });
    await response.deleteOne();
    res.json({ ok: true });
  } catch { res.status(404).json({ error: 'Response not found' }); }
});

/* ---------- BULK DELETE ---------- */
app.delete('/api/account/forms', auth, async (req, res) => {
  const forms = await Form.find({ owner: req.userId });
  const ids = forms.map(f => f._id);
  if (ids.length) await Response.deleteMany({ formId: { $in: ids } });
  await Form.deleteMany({ owner: req.userId });
  res.json({ ok: true, deleted: forms.length });
});

/* ---------- HEALTH ---------- */
app.get('/api/health', (_, res) => res.json({ ok: true, uptime: process.uptime() }));

/* ---------- STATIC ---------- */
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Server error' }); });

/* ---------- START ---------- */
const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error('❌ MONGODB_URI is not set. Copy .env.example → .env and fill it in.');
  process.exit(1);
}
mongoose.connect(MONGODB_URI)
  .then(() => {
    console.log(`✅ MongoDB connected: ${mongoose.connection.name}`);
    if (process.env.GEMINI_API_KEY) {
      console.log(`✅ Gemini API key loaded (${process.env.GEMINI_API_KEY.slice(0, 6)}…)`);
    } else {
      console.warn('⚠️  GEMINI_API_KEY not set — AI generation will fall back to templates.');
    }
    app.listen(PORT, () => console.log(`🚀 AccessiForm → http://localhost:${PORT}`));
  })
  .catch(err => { console.error('❌ MongoDB connection failed:', err.message); process.exit(1); });