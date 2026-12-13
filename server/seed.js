"use strict";

/* ============================================================
   UTILITIES
   ============================================================ */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2, 10));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cssEsc = (s) => (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
const clone = (o) => JSON.parse(JSON.stringify(o));

/* ============================================================
   API CLIENT — with 15-second timeout
   ============================================================ */
const API = '/api';
const getToken = () => localStorage.getItem('af_token');
const setToken = t => t ? localStorage.setItem('af_token', t) : localStorage.removeItem('af_token');

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = 'Bearer ' + token;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  let res;
  try {
    res = await fetch(API + path, { ...opts, headers, signal: controller.signal });
  } catch (e) {
    clearTimeout(timeout);
    if (e.name === 'AbortError') throw new Error('Request timed out — is the server running?');
    throw new Error('Cannot reach server at ' + API + ' — is it running on port 5000?');
  }
  clearTimeout(timeout);

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/* ============================================================
   CONSTANTS
   ============================================================ */
const FIELD_TYPES = {
  text:     { label: 'Short text',     icon: 'Aa' },
  textarea: { label: 'Long text',      icon: '¶'  },
  email:    { label: 'Email address',  icon: '@'  },
  tel:      { label: 'Phone number',   icon: '☎'  },
  number:   { label: 'Number',         icon: '#'  },
  date:     { label: 'Date',           icon: '▤'  },
  url:      { label: 'Website URL',    icon: '🔗' },
  dropdown: { label: 'Dropdown',       icon: '▾'  },
  radio:    { label: 'Radio group',    icon: '◉'  },
  checkbox: { label: 'Checkbox group', icon: '☑'  }
};
const GROUP_TYPES  = ['radio', 'checkbox'];
const OPTION_TYPES = ['dropdown', 'radio', 'checkbox'];
const DEFAULT_THEME = { primary: '#4f46e5', bg: '#ffffff', text: '#111827', font: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif', layout: 'one', radius: 10 };
const FONT_OPTIONS = [
  ['system-ui, -apple-system, Segoe UI, Roboto, sans-serif', 'System sans-serif'],
  ['Georgia, Times, serif', 'Georgia serif'],
  ['Verdana, Geneva, sans-serif', 'Verdana'],
  ['"Trebuchet MS", Helvetica, sans-serif', 'Trebuchet MS'],
  ['"Courier New", monospace', 'Courier mono']
];

function makeField(type, props = {}) {
  return Object.assign({
    id: uid(), type, label: '', placeholder: '', help: '',
    required: false, options: [], autocomplete: ''
  }, props);
}

/* ============================================================
   STATE
   ============================================================ */
const state = {
  user: null,
  forms: [],
  responses: [],
  view: 'dashboard',
  currentFormId: null,
  builderTab: 'build',
  selectedFieldId: null,
  aiPrompt: '',
  aiBusy: false,
  check: null,
  authMode: 'signin',
  responsesFormId: null,
  responseSearch: '',
  publicForm: null,
  publicFormId: null,
  submitErrors: null,
  submitValues: null,
  submitted: false,
  dragId: null
};

const currentForm = () => state.forms.find(f => f.id === state.currentFormId) || null;

/* ============================================================
   SAVE (debounced)
   ============================================================ */
const dirtyForms = new Set();
let saveTimer = null;

function markDirty(form) {
  if (!form || !form.id) return;
  dirtyForms.add(form.id);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSaves, 350);
}

async function flushSaves() {
  clearTimeout(saveTimer); saveTimer = null;
  for (const id of [...dirtyForms]) {
    const f = state.forms.find(x => x.id === id);
    if (!f) { dirtyForms.delete(id); continue; }
    try {
      await api('/forms/' + id, { method: 'PUT', body: JSON.stringify({
        title: f.title, description: f.description, submitText: f.submitText,
        successMessage: f.successMessage, fields: f.fields, theme: f.theme, published: f.published
      }) });
      dirtyForms.delete(id);
    } catch (e) { toast('Save failed: ' + e.message, 'err'); }
  }
}

window.addEventListener('beforeunload', () => {
  const token = getToken();
  if (!token) return;
  for (const id of dirtyForms) {
    const f = state.forms.find(x => x.id === id);
    if (!f) continue;
    fetch(API + '/forms/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({ title: f.title, description: f.description, submitText: f.submitText, successMessage: f.successMessage, fields: f.fields, theme: f.theme, published: f.published }),
      keepalive: true
    });
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSaves(); });

/* ============================================================
   TOASTS
   ============================================================ */
function toast(msg, type = '') {
  const box = $('#toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = '<span aria-hidden="true">' + (type === 'ok' ? '✓' : type === 'err' ? '!' : 'ℹ') + '</span><span>' + esc(msg) + '</span>';
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 2800);
}

/* ============================================================
   THEME HELPERS
   ============================================================ */
function hexToRgb(hex) {
  hex = String(hex || '#000').replace('#', '').trim();
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const n = parseInt(hex, 16);
  return isNaN(n) ? { r: 0, g: 0, b: 0 } : { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgbToHex({ r, g, b }) {
  const h = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + h(r) + h(g) + h(b);
}
function relLum({ r, g, b }) {
  const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const l1 = relLum(hexToRgb(a)), l2 = relLum(hexToRgb(b));
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}
function darkenUntilContrast(hex, against, target) {
  let rgb = hexToRgb(hex);
  for (let i = 0; i < 60; i++) {
    if (contrast(rgbToHex(rgb), against) >= target) break;
    rgb = { r: rgb.r * 0.92, g: rgb.g * 0.92, b: rgb.b * 0.92 };
  }
  return rgbToHex(rgb);
}
function bestTextOn(bg) {
  return contrast('#ffffff', bg) >= contrast('#111827', bg) ? '#ffffff' : '#111827';
}

/* ============================================================
   LOCAL AI TEMPLATE ENGINE (fallback)
   ============================================================ */
const AI_TEMPLATES = [
  { id: 'admission', match: ['university', 'admission', 'college', 'student', 'school', 'academic', 'degree', 'apply'],
    title: 'University Admission Form',
    description: 'Apply for admission to our undergraduate programme. Fields marked * are required.',
    submitText: 'Submit application',
    fields: [
      { type: 'text', label: 'Full name', required: true, autocomplete: 'name', placeholder: 'e.g. Ayesha Khan' },
      { type: 'email', label: 'Email address', required: true, autocomplete: 'email', help: 'We will send your application status to this address.' },
      { type: 'tel', label: 'Phone number', autocomplete: 'tel', placeholder: '+92 300 1234567' },
      { type: 'date', label: 'Date of birth', required: true, autocomplete: 'bday' },
      { type: 'dropdown', label: 'Programme you are applying for', required: true, options: ['Computer Science', 'Business Administration', 'Electrical Engineering', 'Psychology', 'Mathematics'] },
      { type: 'radio', label: 'Study mode', required: true, options: ['Full-time', 'Part-time'] },
      { type: 'text', label: 'Previous institution', required: true, autocomplete: 'organization' },
      { type: 'number', label: 'Year of graduation', required: true, help: 'Enter the four-digit year, for example 2024.' },
      { type: 'textarea', label: 'Personal statement', required: true, help: 'Tell us in 200–300 words why you want to join this programme.' },
      { type: 'checkbox', label: 'Declaration', required: true, options: ['I confirm that the information provided is accurate.'] }
    ] },
  { id: 'contact', match: ['contact', 'enquiry', 'inquiry', 'message', 'support', 'get in touch', 'feedback form'],
    title: 'Contact Us',
    description: 'Send us a message and our team will reply within two working days.',
    submitText: 'Send message',
    fields: [
      { type: 'text', label: 'Your name', required: true, autocomplete: 'name' },
      { type: 'email', label: 'Email address', required: true, autocomplete: 'email', help: 'We will only use this to reply to you.' },
      { type: 'tel', label: 'Phone number', autocomplete: 'tel', help: 'Optional — include a country code.' },
      { type: 'dropdown', label: 'What is your enquiry about?', required: true, options: ['General question', 'Technical support', 'Billing', 'Partnership', 'Something else'] },
      { type: 'textarea', label: 'Your message', required: true, help: 'Please include as much detail as possible.' },
      { type: 'checkbox', label: 'Consent', required: true, options: ['I agree to my details being stored so you can reply to me.'] }
    ] },
  { id: 'feedback', match: ['feedback', 'survey', 'questionnaire', 'satisfaction', 'review', 'rate', 'poll'],
    title: 'Customer Feedback Survey',
    description: 'Thank you for taking a moment to tell us about your experience. It takes about two minutes.',
    submitText: 'Send feedback',
    fields: [
      { type: 'text', label: 'Name', autocomplete: 'name', help: 'Optional — you can respond anonymously.' },
      { type: 'email', label: 'Email address', autocomplete: 'email', help: 'Only if you would like a reply.' },
      { type: 'radio', label: 'How satisfied are you overall?', required: true, options: ['Very satisfied', 'Satisfied', 'Neutral', 'Dissatisfied', 'Very dissatisfied'] },
      { type: 'dropdown', label: 'Which part of our service did you use?', required: true, options: ['Website', 'Mobile app', 'Phone support', 'In person', 'Other'] },
      { type: 'textarea', label: 'What could we do better?', help: 'Your suggestions go straight to our product team.' },
      { type: 'radio', label: 'Would you recommend us to a friend?', required: true, options: ['Yes', 'Maybe', 'No'] }
    ] },
  { id: 'event', match: ['event', 'conference', 'workshop', 'seminar', 'registration', 'ticket', 'webinar', 'summit', 'meetup'],
    title: 'Event Registration Form',
    description: 'Reserve your place at our event. You will receive a confirmation email with joining details.',
    submitText: 'Register',
    fields: [
      { type: 'text', label: 'Full name', required: true, autocomplete: 'name' },
      { type: 'email', label: 'Email address', required: true, autocomplete: 'email' },
      { type: 'tel', label: 'Phone number', autocomplete: 'tel' },
      { type: 'text', label: 'Organisation', autocomplete: 'organization' },
      { type: 'dropdown', label: 'Which session will you attend?', required: true, options: ['Morning session (9:00–12:00)', 'Afternoon session (13:00–16:00)', 'Full day'] },
      { type: 'number', label: 'Number of guests', required: true, help: 'Enter 0 if you are attending alone.' },
      { type: 'dropdown', label: 'Dietary requirements', options: ['No requirements', 'Vegetarian', 'Vegan', 'Gluten free', 'Other'] },
      { type: 'checkbox', label: 'Agreements', required: true, options: ['I agree to the code of conduct.'] }
    ] },
  { id: 'job', match: ['job', 'career', 'employment', 'recruit', 'hiring', 'vacancy', 'application form'],
    title: 'Job Application Form',
    description: 'Apply for a role with our team. We review every application personally.',
    submitText: 'Submit application',
    fields: [
      { type: 'text', label: 'Full name', required: true, autocomplete: 'name' },
      { type: 'email', label: 'Email address', required: true, autocomplete: 'email' },
      { type: 'tel', label: 'Phone number', required: true, autocomplete: 'tel' },
      { type: 'url', label: 'Portfolio or LinkedIn URL', autocomplete: 'url', help: 'Paste a link that starts with https://' },
      { type: 'dropdown', label: 'Position applied for', required: true, options: ['Frontend Developer', 'Backend Developer', 'Product Designer', 'Data Analyst', 'Project Manager'] },
      { type: 'radio', label: 'Preferred working pattern', required: true, options: ['Full-time', 'Part-time', 'Contract'] },
      { type: 'number', label: 'Years of experience', required: true, help: 'Enter a whole number, for example 3.' },
      { type: 'textarea', label: 'Why do you want this role?', required: true, help: 'Keep it to around 150 words.' },
      { type: 'checkbox', label: 'Confirmation', required: true, options: ['I confirm the information I have provided is accurate.'] }
    ] },
  { id: 'health', match: ['health', 'medical', 'patient', 'clinic', 'appointment', 'doctor', 'symptom'],
    title: 'Patient Intake Form',
    description: 'Please complete this form before your first appointment. Your answers are kept confidential.',
    submitText: 'Submit details',
    fields: [
      { type: 'text', label: 'Full name', required: true, autocomplete: 'name' },
      { type: 'date', label: 'Date of birth', required: true, autocomplete: 'bday' },
      { type: 'email', label: 'Email address', required: true, autocomplete: 'email' },
      { type: 'tel', label: 'Phone number', required: true, autocomplete: 'tel' },
      { type: 'dropdown', label: 'Preferred appointment time', required: true, options: ['Morning', 'Afternoon', 'Evening'] },
      { type: 'textarea', label: 'Reason for your visit', required: true, help: 'Describe your symptoms briefly.' },
      { type: 'radio', label: 'Have you visited this clinic before?', required: true, options: ['Yes', 'No'] },
      { type: 'checkbox', label: 'Consent', required: true, options: ['I consent to my information being stored for the purposes of my care.'] }
    ] }
];

function fieldFromTemplate(t) {
  return makeField(t.type, {
    label: t.label || '', placeholder: t.placeholder || '', help: t.help || '',
    required: !!t.required, options: t.options ? t.options.slice() : [], autocomplete: t.autocomplete || ''
  });
}

function generateFormFromPrompt(prompt) {
  const p = String(prompt || '').toLowerCase();
  let best = null, bestScore = 0;
  for (const t of AI_TEMPLATES) {
    const score = t.match.reduce((s, k) => s + (p.includes(k) ? 1 : 0), 0);
    if (score > bestScore) { bestScore = score; best = t; }
  }
  if (best && bestScore >= 1) {
    return { title: best.title, description: best.description, submitText: best.submitText || 'Submit', fields: best.fields.map(fieldFromTemplate) };
  }
  return genericFromPrompt(prompt);
}

function genericFromPrompt(prompt) {
  let subject = String(prompt || '').trim()
    .replace(/^(please\s+)?(can you\s+)?(create|make|build|generate|design|draft|prepare|write)\s+(me\s+)?(a|an|the)?\s*/i, '')
    .replace(/\bform\b/ig, '').replace(/\s+/g, ' ').trim();
  if (!subject) subject = 'Untitled';
  subject = subject.charAt(0).toUpperCase() + subject.slice(1);
  const fields = [
    makeField('text', { label: 'Full name', required: true, autocomplete: 'name' }),
    makeField('email', { label: 'Email address', required: true, autocomplete: 'email', help: 'We will use this to contact you about your submission.' })
  ];
  const lower = String(prompt).toLowerCase();
  if (/phone|call|contact|mobile|whatsapp/.test(lower)) fields.push(makeField('tel', { label: 'Phone number', autocomplete: 'tel' }));
  if (/date|when|schedule|booking|appointment|birth/.test(lower)) fields.push(makeField('date', { label: 'Preferred date', required: true }));
  if (/address|location|city|country/.test(lower)) fields.push(makeField('text', { label: 'Address', autocomplete: 'street-address' }));
  if (/amount|budget|price|quantity|number|age|count/.test(lower)) fields.push(makeField('number', { label: 'Quantity / amount', required: true }));
  fields.push(makeField('dropdown', { label: 'Please select an option', required: true, options: ['Option one', 'Option two', 'Option three'] }));
  fields.push(makeField('textarea', { label: 'Additional details', help: 'Add anything else we should know.' }));
  fields.push(makeField('checkbox', { label: 'Confirmation', required: true, options: ['I confirm the information above is correct.'] }));
  return { title: subject + ' Form', description: 'Please complete all fields marked with an asterisk (*).', submitText: 'Submit', fields };
}

/* ============================================================
   ACCESSIBILITY CHECKER
   ============================================================ */
function runAccessibilityCheck(form) {
  const issues = [];
  const add = (sev, title, detail, fix) => issues.push({ id: uid(), severity: sev, title, detail, fix });
  const fields = form.fields || [];
  const t = form.theme || DEFAULT_THEME;

  if (!form.title || !form.title.trim()) add('error', 'The form has no title', 'Screen reader users navigate by headings. Every form needs a clear title (WCAG 2.4.2, 3.3.2).', 'addTitle');
  else add('pass', 'The form has a descriptive title', '“' + form.title + '” is announced as the form heading.');

  if (!form.description || !form.description.trim()) add('warn', 'The form has no instructions', 'A short description tells everyone what the form is for (WCAG 3.3.2).', 'addDescription');
  else add('pass', 'Instructions are provided', 'The description is programmatically associated with the form.');

  if (fields.length === 0) add('error', 'The form has no fields', 'Add at least one field before publishing.', null);

  const unlabeled = fields.filter(f => !String(f.label || '').trim());
  if (unlabeled.length) add('error', unlabeled.length + ' field' + (unlabeled.length > 1 ? 's have' : ' has') + ' no visible label', 'Every input needs a programmatically associated label (WCAG 1.3.1, 3.3.2, 4.1.2).', null);
  else if (fields.length) add('pass', 'Every field has a visible label', 'Labels are rendered as <label> elements bound to their inputs.');

  const labelCounts = {};
  fields.forEach(f => { const k = String(f.label || '').trim().toLowerCase(); if (k) labelCounts[k] = (labelCounts[k] || 0) + 1; });
  const dupes = Object.keys(labelCounts).filter(k => labelCounts[k] > 1);
  if (dupes.length) add('warn', 'Duplicate field labels', 'These labels appear more than once: ' + dupes.map(d => '“' + d + '”').join(', ') + ' (WCAG 2.4.6).', null);

  const required = fields.filter(f => f.required);
  if (required.length) add('pass', 'Required fields are indicated', required.length + ' field(s) are marked in text and via aria-required (WCAG 1.4.1, 3.3.2).');

  const complex = fields.filter(f => ['date', 'number', 'url', 'textarea'].includes(f.type) && !String(f.help || '').trim());
  if (complex.length) add('warn', complex.length + ' field' + (complex.length > 1 ? 's need' : ' needs') + ' a format hint', 'Fields with specific formats should explain the expected input (WCAG 3.3.2, 3.3.3).', 'addHelp');

  const purposePatterns = [
    [/full name|^name$|your name/i, 'name'], [/e-?mail/i, 'email'], [/phone|mobile|tel/i, 'tel'],
    [/date of birth|birth ?day/i, 'bday'], [/address/i, 'street-address'],
    [/organi[sz]ation|company|institution/i, 'organization'], [/url|website|portfolio|linkedin/i, 'url']
  ];
  const missingAutocomplete = fields.filter(f => {
    if (f.autocomplete) return false;
    if (['dropdown', 'radio', 'checkbox', 'textarea'].includes(f.type)) return false;
    return purposePatterns.some(([re]) => re.test(f.label || ''));
  });
  if (missingAutocomplete.length) add('warn', missingAutocomplete.length + ' field' + (missingAutocomplete.length > 1 ? 's' : '') + ' could help autofill', 'Fields collecting personal data should declare their purpose with autocomplete (WCAG 1.3.5).', 'addAutocomplete');
  else if (fields.length) add('pass', 'Input purpose is identifiable', 'Personal-data fields declare autocomplete tokens.');

  if (fields.some(f => GROUP_TYPES.includes(f.type))) add('pass', 'Choice groups use fieldset and legend', 'Radio/checkbox groups expose their group label to screen readers (WCAG 1.3.1).');

  if (fields.length > 14) add('warn', 'This form has ' + fields.length + ' fields', 'Long forms increase cognitive load. Consider splitting or trimming (WCAG 2.4.6).', null);
  else if (fields.length > 0) add('pass', 'Form length is manageable', fields.length + ' field(s) — within a comfortable range.');

  const textRatio = contrast(t.text, t.bg);
  if (textRatio < 4.5) add('error', 'Body text contrast is ' + textRatio.toFixed(2) + ':1', 'Text must reach at least 4.5:1 against its background (WCAG 1.4.3).', 'fixTextContrast');
  else add('pass', 'Body text contrast is ' + textRatio.toFixed(2) + ':1', 'Meets the 4.5:1 minimum (WCAG 1.4.3).');

  const btnText = bestTextOn(t.primary);
  const btnRatio = contrast(btnText, t.primary);
  if (btnRatio < 4.5) add('error', 'Submit button contrast is ' + btnRatio.toFixed(2) + ':1', 'Button label text must reach 4.5:1 against the button background (WCAG 1.4.3).', 'darkenPrimary');
  else add('pass', 'Submit button contrast is ' + btnRatio.toFixed(2) + ':1', 'Meets the 4.5:1 minimum (WCAG 1.4.3).');

  add('pass', 'Focus is always visible', 'All controls get a high-contrast focus ring (WCAG 2.4.7, 2.1.1).');
  add('pass', 'Field order is keyboard operable', 'Move up/down buttons avoid mouse-only reordering (WCAG 2.1.1).');
  add('pass', 'Errors are announced and described in text', 'On submit, an error summary is focused and linked with aria-describedby (WCAG 3.3.1, 3.3.3).');
  add('pass', 'Page language is set', 'The document declares lang="en" (WCAG 3.1.1).');

  const errors = issues.filter(i => i.severity === 'error').length;
  const warnings = issues.filter(i => i.severity === 'warn').length;
  const passes = issues.filter(i => i.severity === 'pass').length;
  const score = Math.max(0, Math.round(100 - (errors * 16) - (warnings * 6)));
  return { issues, errors, warnings, passes, score };
}

/* ============================================================
   AUTH VIEW
   ============================================================ */
function renderAuth() {
  const wrap = document.createElement('div');
  wrap.className = 'auth';
  wrap.innerHTML = `
    <div class="auth-brand">
      <div class="brand" style="margin-bottom:28px">
        <span class="brand-mark" style="background:rgba(255,255,255,.18)">A</span>
        <span>AccessiForm</span>
      </div>
      <h1>Describe a form.<br>Get an accessible one.</h1>
      <p>AccessiForm turns a plain-English prompt into a professional, WCAG-checked online form — then checks every label, colour and control before you publish.</p>
      <ul class="auth-points">
        <li><span class="tick" aria-hidden="true">✓</span><span>AI generates the fields you actually need</span></li>
        <li><span class="tick" aria-hidden="true">✓</span><span>Drag-and-drop editor with keyboard controls</span></li>
        <li><span class="tick" aria-hidden="true">✓</span><span>Real accessibility checks — labels, contrast, input purpose</span></li>
        <li><span class="tick" aria-hidden="true">✓</span><span>Publish, collect and export responses</span></li>
      </ul>
    </div>
    <div class="auth-panel">
      <div class="auth-card">
        <h2>${state.authMode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
        <p>${state.authMode === 'signin' ? 'Sign in to manage your forms and responses.' : 'Start building accessible forms in under a minute.'}</p>
        <div class="seg" role="tablist" aria-label="Authentication mode">
          <button role="tab" data-action="auth-mode" data-mode="signin" aria-selected="${state.authMode === 'signin'}">Sign in</button>
          <button role="tab" data-action="auth-mode" data-mode="signup" aria-selected="${state.authMode === 'signup'}">Sign up</button>
        </div>
        <form id="authForm" novalidate>
          ${state.authMode === 'signup' ? `<div class="field"><label class="label" for="auName">Full name</label><input class="input" id="auName" name="name" type="text" autocomplete="name" required></div>` : ''}
          <div class="field"><label class="label" for="auEmail">Email address</label><input class="input" id="auEmail" name="email" type="email" autocomplete="email" required placeholder="you@example.com"></div>
          <div class="field"><label class="label" for="auPass">Password</label><input class="input" id="auPass" name="password" type="password" autocomplete="${state.authMode === 'signin' ? 'current-password' : 'new-password'}" required placeholder="At least 6 characters"></div>
          <div id="authError" role="alert" style="color:#b91c1c;font-size:13px;font-weight:600;min-height:18px;margin-bottom:10px"></div>
          <button class="btn primary block" type="submit">${state.authMode === 'signin' ? 'Sign in' : 'Create account'}</button>
        </form>
      </div>
    </div>`;
  return wrap;
}

/* ============================================================
   SHELL + NAV
   ============================================================ */
function renderShell() {
  const el = document.createElement('div');
  el.className = 'shell';
  el.innerHTML = `<a class="skip" href="#main">Skip to main content</a>${sidebarHTML()}<main id="main" class="main">${mainHTML()}</main>`;
  return el;
}

function sidebarHTML() {
  const items = [
    { id: 'dashboard', label: 'Dashboard', icon: '▦' },
    { id: 'responses', label: 'Responses', icon: '✉' },
    { id: 'settings',  label: 'Settings',  icon: '⚙' }
  ];
  return `<aside class="sidebar">
    <div class="brand"><span class="brand-mark" aria-hidden="true">A</span><span class="brand-name">AccessiForm</span></div>
    <nav aria-label="Main navigation">
      ${items.map(n => `<button class="nav-link ${state.view === n.id ? 'active' : ''}" data-action="nav" data-view="${n.id}" ${state.view === n.id ? 'aria-current="page"' : ''}><span aria-hidden="true">${n.icon}</span> ${n.label}</button>`).join('')}
    </nav>
    <button class="btn primary block" data-action="new-form"><span aria-hidden="true">+</span> New form</button>
    <div class="sidebar-foot">
      <div class="user-chip"><span class="avatar" aria-hidden="true">${esc(initials(state.user.name))}</span><span>${esc(state.user.name)}</span></div>
      <button class="btn ghost sm" data-action="logout">Log out</button>
    </div>
  </aside>`;
}

function mainHTML() {
  switch (state.view) {
    case 'builder':   return builderHTML();
    case 'responses': return responsesHTML();
    case 'settings':  return settingsHTML();
    default:          return dashboardHTML();
  }
}

/* ============================================================
   DASHBOARD
   ============================================================ */
function dashboardHTML() {
  const forms = state.forms;
  const totalResponses = forms.reduce((s, f) => s + (f.responseCount || 0), 0);
  const published = forms.filter(f => f.published).length;

  const cards = forms.length ? forms.map(f => {
    const rc = f.responseCount || 0;
    return `<article class="card form-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <h3 title="${esc(f.title)}">${esc(f.title) || 'Untitled form'}</h3>
        <span class="badge ${f.published ? 'ok' : ''}">${f.published ? '● Published' : '○ Draft'}</span>
      </div>
      <p style="font-size:13px;color:var(--muted);margin:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:38px">${esc(f.description) || 'No description yet.'}</p>
      <div class="meta"><span>${f.fields.length} field${f.fields.length === 1 ? '' : 's'}</span><span>${rc} response${rc === 1 ? '' : 's'}</span></div>
      <div class="actions">
        <button class="btn sm primary" data-action="edit-form" data-id="${f.id}">Edit</button>
        <button class="btn sm" data-action="view-responses" data-id="${f.id}">Responses</button>
        <button class="btn sm" data-action="open-public" data-id="${f.id}">View</button>
        <button class="btn sm danger" data-action="delete-form" data-id="${f.id}" aria-label="Delete ${esc(f.title)}">Delete</button>
      </div>
    </article>`;
  }).join('') : `<div class="card empty" style="grid-column:1/-1">
      <div class="big" aria-hidden="true">◫</div>
      <h3 style="color:var(--text)">No forms yet</h3>
      <p>Describe the form you need and let the AI draft it for you.</p>
      <button class="btn primary" data-action="new-form">Create your first form</button>
    </div>`;

  return `<div class="page-head">
    <div><h1>Dashboard</h1><p>Hello ${esc(state.user.name.split(' ')[0])} — here is what is happening with your forms.</p></div>
    <button class="btn primary" data-action="new-form"><span aria-hidden="true">+</span> New form</button>
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-bottom:28px">
    ${[['Forms', forms.length], ['Published', published], ['Responses', totalResponses]].map(([k, v]) => `
      <div class="card card-pad" style="padding:16px 18px">
        <div style="font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)">${k}</div>
        <div style="font-size:28px;font-weight:800;letter-spacing:-.03em">${v}</div>
      </div>`).join('')}
  </div>
  <h2 class="section-title">My forms</h2>
  <div class="grid-forms">${cards}</div>`;
}

/* ============================================================
   BUILDER
   ============================================================ */
function builderHTML() {
  const f = currentForm();
  if (!f) return `<div class="card empty"><h3>Form not found</h3><button class="btn primary" data-action="nav" data-view="dashboard">Back to dashboard</button></div>`;
  return `<div class="builder-top">
    <button class="btn ghost sm" data-action="nav" data-view="dashboard"><span aria-hidden="true">←</span> Dashboard</button>
    <label class="sr-only" for="formTitleInput">Form title</label>
    <input class="form-title-input" id="formTitleInput" value="${esc(f.title)}" data-bind="title" placeholder="Untitled form">
    <span class="badge ${f.published ? 'ok' : 'warn'}">${f.published ? '● Published' : '○ Draft'}</span>
    <button class="btn sm" data-action="toggle-publish">${f.published ? 'Unpublish' : 'Publish'}</button>
    ${f.published ? `<button class="btn sm" data-action="copy-link">Copy link</button>` : ''}
    <button class="btn sm primary" data-action="open-public" data-id="${f.id}">${f.published ? 'Open live form' : 'Preview'}</button>
  </div>
  <div class="tabs" role="tablist" aria-label="Builder sections">
    ${[['build', 'Build'], ['design', 'Design'], ['check', 'Accessibility'], ['preview', 'Preview']].map(([id, label]) => `
      <button class="tab" role="tab" data-action="builder-tab" data-tab="${id}" aria-selected="${state.builderTab === id}">${label}${id === 'check' && state.check ? ' · ' + state.check.score : ''}</button>`).join('')}
  </div>
  <div role="tabpanel">${builderTabHTML(f)}</div>`;
}

function builderTabHTML(f) {
  switch (state.builderTab) {
    case 'design':  return designTabHTML(f);
    case 'check':   return checkTabHTML(f);
    case 'preview': return previewTabHTML(f);
    default:        return buildTabHTML(f);
  }
}

function buildTabHTML(f) {
  const sel = f.fields.find(x => x.id === state.selectedFieldId) || null;
  const fieldItems = f.fields.map((fd, i) => `
    <li class="field-item ${state.selectedFieldId === fd.id ? 'selected' : ''}" draggable="true"
        data-field-id="${fd.id}" data-action="select-field" data-id="${fd.id}"
        aria-label="Field ${i + 1}: ${esc(fd.label) || 'untitled'}">
      <span class="drag-handle" aria-hidden="true">⠿</span>
      <div class="field-meta">
        <div class="fl">${esc(fd.label) || '<em>Untitled field</em>'}${fd.required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</div>
        <div class="fs">${FIELD_TYPES[fd.type].label}${fd.required ? ' · required' : ''}${OPTION_TYPES.includes(fd.type) ? ' · ' + fd.options.length + ' options' : ''}</div>
      </div>
      <div class="field-actions">
        <button class="icon-btn" data-action="move-up" data-id="${fd.id}" aria-label="Move field ${i + 1} up" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="icon-btn" data-action="move-down" data-id="${fd.id}" aria-label="Move field ${i + 1} down" ${i === f.fields.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="icon-btn" data-action="duplicate-field" data-id="${fd.id}" aria-label="Duplicate field ${i + 1}">⧉</button>
        <button class="icon-btn danger" data-action="delete-field" data-id="${fd.id}" aria-label="Delete field ${i + 1}">✕</button>
      </div>
    </li>`).join('');

  return `<div class="builder-grid">
    <div>
      <div class="ai-box">
        <h3><span aria-hidden="true">✦</span> AI form generator <span style="font-size:11px;font-weight:600;color:#7c3aed;background:#f0e7ff;padding:2px 7px;border-radius:999px;margin-left:4px">Gemini</span></h3>
        <p>Describe the form you need in plain English — Gemini will draft suitable fields for you.</p>
        <div class="ai-row">
          <label class="sr-only" for="aiPrompt">Describe your form</label>
          <input class="input" id="aiPrompt" data-bind="aiPrompt" value="${esc(state.aiPrompt)}" placeholder="e.g. Create a university admission form" ${state.aiBusy ? 'disabled' : ''}>
          <button class="btn primary" data-action="ai-generate" ${state.aiBusy ? 'disabled' : ''}>${state.aiBusy ? 'Generating…' : 'Generate'}</button>
        </div>
        ${state.aiBusy ? `<div class="thinking"><span class="dotpulse"><i></i><i></i><i></i></span> Asking Gemini to design your form…</div>` : ''}
        <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:12px">
          ${['University admission form', 'Contact us form', 'Customer feedback survey', 'Event registration', 'Job application'].map(s =>
            `<button class="chip" data-action="ai-suggest" data-prompt="${esc(s)}">${esc(s)}</button>`).join('')}
        </div>
      </div>
      <div class="section-title">Form fields (${f.fields.length})</div>
      ${f.fields.length ? `<ul class="field-list" id="fieldList">${fieldItems}</ul>` : `<div class="card empty" style="padding:40px 20px"><div class="big" aria-hidden="true">⌗</div><p>This form has no fields yet. Use the AI generator above, or add one below.</p></div>`}
      <div class="add-field-bar">
        <span style="font-size:13px;font-weight:700;color:var(--muted);align-self:center;margin-right:4px">Add field:</span>
        ${Object.entries(FIELD_TYPES).map(([k, v]) => `<button class="chip" data-action="add-field" data-type="${k}">+ ${v.label}</button>`).join('')}
      </div>
    </div>
    <aside class="inspector">${sel ? fieldInspectorHTML(sel) : formInspectorHTML(f)}</aside>
  </div>`;
}

function formInspectorHTML(f) {
  return `<div class="card card-pad">
    <h3 style="font-size:15px">Form settings</h3>
    <p style="font-size:13px;color:var(--muted);margin-bottom:16px">Select a field on the left to edit it.</p>
    <div class="field"><label class="label" for="fTitle">Title</label><input class="input" id="fTitle" data-bind="form.title" value="${esc(f.title)}"></div>
    <div class="field"><label class="label" for="fDesc">Description / instructions</label><textarea class="textarea" id="fDesc" data-bind="form.description" rows="3">${esc(f.description)}</textarea><p class="hint">Explains what the form is for — required by WCAG 3.3.2.</p></div>
    <div class="field"><label class="label" for="fSubmit">Submit button text</label><input class="input" id="fSubmit" data-bind="form.submitText" value="${esc(f.submitText || 'Submit')}"></div>
    <div class="field" style="margin-bottom:0"><label class="label" for="fSuccess">Thank-you message</label><textarea class="textarea" id="fSuccess" data-bind="form.successMessage" rows="2">${esc(f.successMessage || 'Thank you — your response has been recorded.')}</textarea></div>
  </div>`;
}

function fieldInspectorHTML(fd) {
  const isOption = OPTION_TYPES.includes(fd.type);
  const canAutocomplete = ['text', 'email', 'tel', 'url', 'number', 'date'].includes(fd.type);
  return `<div class="card card-pad">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <h3 style="font-size:15px;margin:0">Field settings</h3>
      <button class="icon-btn" data-action="deselect-field" aria-label="Close field settings">✕</button>
    </div>
    <div class="field"><label class="label" for="fdLabel">Label <span class="req" aria-hidden="true">*</span></label><input class="input" id="fdLabel" data-bind="field.label" value="${esc(fd.label)}" placeholder="e.g. Email address"><p class="hint">Always visible, never a placeholder.</p></div>
    <div class="field"><label class="label" for="fdType">Field type</label><select class="select" id="fdType" data-bind="field.type">${Object.entries(FIELD_TYPES).map(([k, v]) => `<option value="${k}" ${fd.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
    ${isOption ? `<div class="field"><label class="label">Options</label><div class="opt-list">${fd.options.map((o, i) => `<div class="opt-row"><input class="input" data-bind="field.option" data-index="${i}" value="${esc(o)}" aria-label="Option ${i + 1}"><button class="icon-btn danger" data-action="remove-option" data-index="${i}" aria-label="Remove option ${i + 1}">✕</button></div>`).join('')}</div><button class="btn sm" data-action="add-option">+ Add option</button></div>`
    : `<div class="field"><label class="label" for="fdPlaceholder">Placeholder (optional)</label><input class="input" id="fdPlaceholder" data-bind="field.placeholder" value="${esc(fd.placeholder)}"><p class="hint">Supporting hint only — never a substitute for the label.</p></div>`}
    <div class="field"><label class="label" for="fdHelp">Help text (optional)</label><textarea class="textarea" id="fdHelp" data-bind="field.help" rows="2">${esc(fd.help)}</textarea></div>
    ${canAutocomplete ? `<div class="field"><label class="label" for="fdAuto">Autocomplete purpose</label><input class="input" id="fdAuto" data-bind="field.autocomplete" value="${esc(fd.autocomplete)}" placeholder="e.g. email"><p class="hint">Helps autofill and assistive tech (WCAG 1.3.5).</p></div>` : ''}
    <div class="field"><label style="display:flex;gap:9px;align-items:center;font-size:14px;font-weight:600;cursor:pointer"><input type="checkbox" data-bind="field.required" ${fd.required ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--primary)"> Required field</label></div>
    <div style="display:flex;gap:8px;padding-top:14px;border-top:1px solid #f0f1f7"><button class="btn sm danger" data-action="delete-field" data-id="${fd.id}">Delete field</button></div>
  </div>`;
}

function designTabHTML(f) {
  const t = f.theme || DEFAULT_THEME;
  const presets = [
    ['Indigo', '#4f46e5', '#ffffff', '#111827'],
    ['Forest', '#047857', '#ffffff', '#0f172a'],
    ['Slate', '#334155', '#f8fafc', '#0f172a'],
    ['Plum', '#7e22ce', '#ffffff', '#1a1025'],
    ['Amber', '#b45309', '#fffdf7', '#1c1917']
  ];
  return `<div class="builder-grid">
    <div class="card card-pad">
      <h3 style="font-size:15px">Customise your form</h3>
      <p style="font-size:13px;color:var(--muted);margin-bottom:18px">Every colour you pick is re-checked for contrast in the Accessibility tab.</p>
      <div class="section-title">Presets</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:22px">
        ${presets.map(([name, p, bg, tx]) => `<button class="chip" data-action="apply-preset" data-primary="${p}" data-bg="${bg}" data-text="${tx}" style="display:inline-flex;align-items:center;gap:7px"><span style="width:13px;height:13px;border-radius:4px;background:${p};display:inline-block;border:1px solid rgba(0,0,0,.15)"></span>${name}</button>`).join('')}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
        <div class="field"><label class="label" for="cPrimary">Primary colour</label><div style="display:flex;gap:8px"><input type="color" id="cPrimary" data-bind="theme.primary" value="${t.primary}" style="width:44px;height:40px;border:1px solid var(--border);border-radius:9px;background:#fff;padding:3px;cursor:pointer"><input class="input" data-bind="theme.primary" value="${t.primary}" aria-label="Primary colour hex value"></div></div>
        <div class="field"><label class="label" for="cBg">Background</label><div style="display:flex;gap:8px"><input type="color" id="cBg" data-bind="theme.bg" value="${t.bg}" style="width:44px;height:40px;border:1px solid var(--border);border-radius:9px;background:#fff;padding:3px;cursor:pointer"><input class="input" data-bind="theme.bg" value="${t.bg}" aria-label="Background colour hex value"></div></div>
        <div class="field"><label class="label" for="cText">Text colour</label><div style="display:flex;gap:8px"><input type="color" id="cText" data-bind="theme.text" value="${t.text}" style="width:44px;height:40px;border:1px solid var(--border);border-radius:9px;background:#fff;padding:3px;cursor:pointer"><input class="input" data-bind="theme.text" value="${t.text}" aria-label="Text colour hex value"></div></div>
        <div class="field"><label class="label" for="cFont">Font family</label><select class="select" id="cFont" data-bind="theme.font">${FONT_OPTIONS.map(([v, l]) => `<option value="${v}" ${t.font === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label class="label" for="cLayout">Layout</label><select class="select" id="cLayout" data-bind="theme.layout"><option value="one" ${t.layout === 'one' ? 'selected' : ''}>Single column</option><option value="two" ${t.layout === 'two' ? 'selected' : ''}>Two columns</option></select></div>
        <div class="field"><label class="label" for="cRadius">Corner radius — <span id="radiusOut">${t.radius}px</span></label><input type="range" id="cRadius" min="0" max="24" value="${t.radius}" data-bind="theme.radius" style="width:100%;accent-color:var(--primary)"></div>
      </div>
    </div>
    <aside class="inspector"><div class="section-title">Live preview</div><div style="transform:scale(.92);transform-origin:top center">${renderFormHTML(f, { mode: 'preview', compact: true })}</div></aside>
  </div>`;
}

function checkTabHTML(f) {
  const c = state.check;
  const ring = c ? (() => {
    const color = c.score >= 90 ? '#0f766e' : c.score >= 65 ? '#b45309' : '#b91c1c';
    return `background:conic-gradient(${color} ${c.score * 3.6}deg, #eceef6 0deg)`;
  })() : 'background:#eceef6';
  return `<div class="card card-pad" style="margin-bottom:16px">
    <div class="score-wrap">
      <div class="score-ring" style="${ring}" role="img" aria-label="${c ? 'Accessibility score ' + c.score + ' out of 100' : 'Not checked yet'}"><span>${c ? c.score : '—'}</span></div>
      <div style="flex:1;min-width:220px">
        <h3 style="font-size:17px;margin-bottom:4px">Accessibility report</h3>
        <p style="font-size:13.5px;color:var(--muted);margin:0 0 12px">${c ? `${c.errors} error${c.errors === 1 ? '' : 's'} · ${c.warnings} warning${c.warnings === 1 ? '' : 's'} · ${c.passes} check${c.passes === 1 ? '' : 's'} passed` : 'Run a check to test labels, contrast, input purpose and more against WCAG 2.1 AA.'}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn primary" data-action="run-check">${c ? 'Re-run check' : 'Run accessibility check'}</button>
          ${c && (c.errors || c.warnings) ? `<button class="btn" data-action="auto-fix">Auto-fix what I can</button>` : ''}
        </div>
      </div>
    </div>
    <p style="font-size:12.5px;color:var(--muted);margin:0;border-top:1px solid #f0f1f7;padding-top:14px"><strong>Note:</strong> automated checks catch roughly a third of accessibility problems. Always test with a keyboard and a screen reader before publishing.</p>
  </div>
  ${c ? `<div class="section-title">Findings</div>${c.issues.map(i => {
    const icon = i.severity === 'error' ? '✕' : i.severity === 'warn' ? '!' : '✓';
    const cls = i.severity === 'error' ? 'err' : i.severity === 'warn' ? 'warn' : 'ok';
    const badge = i.severity === 'error' ? 'Must fix' : i.severity === 'warn' ? 'Should fix' : 'Passes';
    return `<div class="issue ${cls}"><span class="ic" aria-hidden="true">${icon}</span><div style="flex:1"><h4>${esc(i.title)} <span class="badge ${cls}" style="margin-left:6px">${badge}</span></h4><p>${esc(i.detail)}</p>${i.fix ? `<button class="btn sm fix" data-action="apply-fix" data-fix="${i.fix}">Fix this for me</button>` : ''}</div></div>`;
  }).join('')}` : ''}`;
}

function previewTabHTML(f) {
  return `<div style="display:flex;gap:10px;align-items:center;margin-bottom:14px;flex-wrap:wrap"><span class="badge info">Preview</span><span style="font-size:13px;color:var(--muted)">This is exactly what people filling in your form will see.</span></div><div class="pv-shell">${renderFormHTML(f, { mode: 'preview' })}</div>`;
}

/* ============================================================
   FORM RENDERING
   ============================================================ */
function renderFormHTML(form, opts = {}) {
  const t = Object.assign({}, DEFAULT_THEME, form.theme || {});
  const mode = opts.mode || 'preview';
  const errors = opts.errors || {};
  const values = opts.values || {};
  const two = t.layout === 'two' && !opts.compact;
  const vars = `--f-bg:${esc(t.bg)};--f-text:${esc(t.text)};--f-primary:${esc(t.primary)};--f-font:${esc(t.font)};--f-radius:${Number(t.radius) || 0}px;`;
  const fieldHTML = form.fields.map(fd => renderFieldHTML(fd, { errors, values })).join('');
  const summary = Object.keys(errors).length ? `<div class="pv-summary" role="alert" tabindex="-1" id="errorSummary"><h3>There ${Object.keys(errors).length === 1 ? 'is 1 problem' : 'are ' + Object.keys(errors).length + ' problems'} with your submission</h3><ul>${Object.entries(errors).map(([fid, msg]) => {
    const fd = form.fields.find(x => x.id === fid);
    return `<li><a href="#fld-${esc(fid)}" style="color:#7f1d1d">${esc(fd ? fd.label || 'Untitled field' : 'Field')}: ${esc(msg)}</a></li>`;
  }).join('')}</ul></div>` : '';
  return `<div class="pv-form ${two ? 'pv-two' : ''}" style="${vars}">
    <div class="pv-head"><h2 class="pv-title">${esc(form.title) || 'Untitled form'}</h2>${form.description ? `<p class="pv-desc">${esc(form.description)}</p>` : ''}</div>
    ${summary}
    <form class="pv-fields" novalidate data-form-id="${esc(form.id)}" data-mode="${mode}">
      ${fieldHTML}
      <div class="pv-actions pv-full"><button type="submit" class="pv-submit">${esc(form.submitText || 'Submit')}</button><p class="pv-note">Fields marked with <span class="req">*</span> are required.</p></div>
    </form>
  </div>`;
}

function renderFieldHTML(fd, opts) {
  const err = opts.errors[fd.id];
  const val = opts.values[fd.id];
  const helpId = 'help-' + fd.id;
  const errId = 'err-' + fd.id;
  const inputId = 'fld-' + fd.id;
  const descIds = [fd.help ? helpId : null, err ? errId : null].filter(Boolean).join(' ');
  const descAttr = descIds ? ` aria-describedby="${descIds}"` : '';
  const invalidAttr = err ? ' aria-invalid="true"' : '';
  const reqAttr = fd.required ? ' aria-required="true"' : '';
  const autoAttr = fd.autocomplete ? ` autocomplete="${esc(fd.autocomplete)}"` : '';
  const full = ['textarea', 'radio', 'checkbox'].includes(fd.type) ? ' pv-full' : '';
  const helpHTML = fd.help ? `<p class="pv-help" id="${helpId}">${esc(fd.help)}</p>` : '';
  const errHTML = err ? `<p class="pv-err" id="${errId}"><span aria-hidden="true">⚠ </span>${esc(err)}</p>` : '';
  const reqMark = fd.required ? ` <span class="req" aria-hidden="true">*</span><span class="sr-only"> (required)</span>` : '';
  const base = `id="${inputId}" name="${esc(fd.id)}"${reqAttr}${descAttr}${invalidAttr}${autoAttr}`;

  if (GROUP_TYPES.includes(fd.type)) {
    const opts2 = fd.options.length ? fd.options : ['Option 1'];
    const items = opts2.map((o, i) => {
      const oid = `${inputId}-${i}`;
      const checked = fd.type === 'checkbox' ? Array.isArray(val) && val.includes(o) : val === o;
      return `<label class="pv-opt" for="${oid}"><input type="${fd.type === 'checkbox' ? 'checkbox' : 'radio'}" id="${oid}" name="${esc(fd.id)}" value="${esc(o)}" ${checked ? 'checked' : ''}><span>${esc(o)}</span></label>`;
    }).join('');
    return `<div class="pv-group${full}"><fieldset class="pv-group"${descAttr}${reqAttr}${invalidAttr} style="border:0;padding:0;margin:0"><legend class="pv-label">${esc(fd.label) || 'Untitled field'}${reqMark}</legend>${helpHTML}<div class="pv-options">${items}</div>${errHTML}</fieldset></div>`;
  }
  if (fd.type === 'dropdown') {
    const opts2 = fd.options.length ? fd.options : ['Option 1'];
    return `<div class="${full.trim()}"><label class="pv-label" for="${inputId}">${esc(fd.label) || 'Untitled field'}${reqMark}</label>${helpHTML}<select class="pv-select" ${base}><option value="">Please choose…</option>${opts2.map(o => `<option value="${esc(o)}" ${val === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>${errHTML}</div>`;
  }
  if (fd.type === 'textarea') {
    return `<div class="pv-full"><label class="pv-label" for="${inputId}">${esc(fd.label) || 'Untitled field'}${reqMark}</label>${helpHTML}<textarea class="pv-textarea" rows="4" ${base}>${esc(val || '')}</textarea>${errHTML}</div>`;
  }
  const typeMap = { text: 'text', email: 'email', tel: 'tel', number: 'number', date: 'date', url: 'url' };
  return `<div class="${full.trim()}"><label class="pv-label" for="${inputId}">${esc(fd.label) || 'Untitled field'}${reqMark}</label>${helpHTML}<input class="pv-input" type="${typeMap[fd.type] || 'text'}" ${base} value="${esc(val || '')}" ${fd.placeholder ? `placeholder="${esc(fd.placeholder)}"` : ''}>${errHTML}</div>`;
}

/* ============================================================
   PUBLIC FORM
   ============================================================ */
function renderPublic() {
  const form = state.publicForm;
  const wrap = document.createElement('div');
  wrap.style.cssText = 'min-height:100vh;background:#eef0f6;padding:28px 16px 60px';
  if (!form) {
    wrap.innerHTML = `<div class="card empty" style="max-width:520px;margin:60px auto"><h3>Form not found</h3><p>This form may have been deleted or unpublished.</p><button class="btn primary" data-action="exit-public">Back</button></div>`;
    return wrap;
  }
  if (state.submitted) {
    wrap.innerHTML = `<div class="card" style="max-width:620px;margin:40px auto;padding:44px 36px;text-align:center">
      <div style="width:64px;height:64px;border-radius:50%;background:var(--ok-l);color:var(--ok);display:grid;place-items:center;font-size:30px;margin:0 auto 20px" aria-hidden="true">✓</div>
      <h2 style="font-size:24px" role="status">Response recorded</h2>
      <p style="color:var(--muted);max-width:44ch;margin:0 auto 24px">${esc(form.successMessage || 'Thank you — your response has been recorded.')}</p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button class="btn" data-action="public-again">Submit another response</button><button class="btn primary" data-action="exit-public">Back to dashboard</button></div>
    </div>`;
    return wrap;
  }
  wrap.innerHTML = `
    <div style="max-width:700px;margin:0 auto 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <span class="badge ok">● Live form</span>
      <div style="display:flex;gap:8px"><button class="btn sm" data-action="copy-link">Copy link</button><button class="btn ghost sm" data-action="exit-public">← Back</button></div>
    </div>
    <div style="max-width:700px;margin:0 auto">${renderFormHTML(form, { mode: 'public', errors: state.submitErrors || {}, values: state.submitValues || {} })}</div>`;
  if (state.submitErrors) setTimeout(() => { const s = document.getElementById('errorSummary'); if (s) s.focus(); }, 30);
  return wrap;
}

/* ============================================================
   RESPONSES
   ============================================================ */
function responsesHTML() {
  if (!state.forms.length) {
    return `<div class="page-head"><div><h1>Responses</h1><p>Collected submissions appear here.</p></div></div><div class="card empty"><div class="big" aria-hidden="true">✉</div><h3 style="color:var(--text)">No forms yet</h3><p>Create and publish a form to start collecting responses.</p><button class="btn primary" data-action="new-form">Create a form</button></div>`;
  }
  const fid = state.responsesFormId && state.forms.some(f => f.id === state.responsesFormId) ? state.responsesFormId : state.forms[0].id;
  const form = state.forms.find(f => f.id === fid);
  let rows = state.responses.slice();
  const q = state.responseSearch.trim().toLowerCase();
  if (q) rows = rows.filter(r => Object.values(r.values).some(v => (Array.isArray(v) ? v.join(' ') : String(v || '')).toLowerCase().includes(q)));
  rows.sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));
  const cols = form.fields.slice(0, 4);
  const totalForForm = form.responseCount || 0;

  return `<div class="page-head">
    <div><h1>Responses</h1><p>${totalForForm} submission(s) for “${esc(form.title)}”.</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-action="export-csv" ${rows.length ? '' : 'disabled'}>Export CSV</button><button class="btn" data-action="open-public" data-id="${fid}">Open form</button></div>
  </div>
  <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px">
    <div style="flex:1;min-width:200px"><label class="sr-only" for="respForm">Choose a form</label><select class="select" id="respForm" data-bind="responsesFormId">${state.forms.map(f => `<option value="${f.id}" ${f.id === fid ? 'selected' : ''}>${esc(f.title) || 'Untitled'} (${f.responseCount || 0})</option>`).join('')}</select></div>
    <div style="flex:2;min-width:220px"><label class="sr-only" for="respSearch">Search responses</label><input class="input" id="respSearch" data-bind="responseSearch" value="${esc(state.responseSearch)}" placeholder="Search responses…" type="search"></div>
  </div>
  ${rows.length ? `<div class="table-wrap"><table><caption class="sr-only">Responses to ${esc(form.title)}</caption>
    <thead><tr><th scope="col">Submitted</th>${cols.map(c => `<th scope="col">${esc(c.label) || 'Untitled'}</th>`).join('')}<th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${rows.map(r => `<tr>
      <td style="white-space:nowrap;color:var(--muted)">${new Date(r.submittedAt).toLocaleString()}</td>
      ${cols.map(c => { const v = r.values[c.id]; const txt = Array.isArray(v) ? v.join(', ') : (v || ''); return `<td>${txt ? esc(txt) : '<span style="color:#b6bccd">—</span>'}</td>`; }).join('')}
      <td><button class="icon-btn danger" data-action="delete-response" data-id="${r.id}" aria-label="Delete this response">✕</button></td>
    </tr>`).join('')}</tbody></table></div>
    <p class="hint" style="margin-top:10px">Showing ${rows.length} of ${totalForForm} responses${cols.length < form.fields.length ? ' · first ' + cols.length + ' fields' : ''}. Export CSV for the full dataset.</p>`
  : `<div class="card empty"><div class="big" aria-hidden="true">✉</div><h3 style="color:var(--text)">No responses yet</h3><p>${q ? 'No responses match your search.' : 'Share your live form to start collecting responses.'}</p><button class="btn primary" data-action="open-public" data-id="${fid}">Open the form</button></div>`}`;
}

/* ============================================================
   SETTINGS
   ============================================================ */
function settingsHTML() {
  const totalResponses = state.forms.reduce((s, f) => s + (f.responseCount || 0), 0);
  return `<div class="page-head"><div><h1>Settings</h1><p>Manage your account and data.</p></div></div>
  <div class="card card-pad" style="max-width:560px;margin-bottom:16px">
    <h3 style="font-size:16px">Profile</h3>
    <div class="field"><label class="label" for="setName">Full name</label><input class="input" id="setName" data-bind="user.name" value="${esc(state.user.name)}"><p class="hint">Name changes are stored in your local session only.</p></div>
    <div class="field" style="margin-bottom:0"><label class="label" for="setEmail">Email address</label><input class="input" id="setEmail" type="email" value="${esc(state.user.email)}" disabled></div>
  </div>
  <div class="card card-pad" style="max-width:560px;margin-bottom:16px">
    <h3 style="font-size:16px">Data</h3>
    <p style="font-size:13.5px;color:var(--muted)">You have <strong>${state.forms.length}</strong> form(s) and <strong>${totalResponses}</strong> response(s) stored on the server.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn danger" data-action="clear-data">Delete all forms and responses</button><button class="btn" data-action="logout">Log out</button></div>
  </div>
  <div class="card card-pad" style="max-width:560px">
    <h3 style="font-size:16px">About accessibility checking</h3>
    <p style="font-size:13.5px;color:var(--muted);margin:0">AccessiForm runs automated WCAG 2.1 AA checks for labels, contrast ratios, input purpose, required-field indication, format hints and error identification. Automated testing cannot guarantee full compliance — pair it with manual keyboard and screen-reader testing.</p>
  </div>`;
}

/* ============================================================
   VALIDATION
   ============================================================ */
function validateSubmission(form, values) {
  const errors = {};
  form.fields.forEach(fd => {
    const v = values[fd.id];
    const empty = Array.isArray(v) ? v.length === 0 : !String(v || '').trim();
    if (fd.required && empty) { errors[fd.id] = 'This field is required.'; return; }
    if (empty) return;
    const s = Array.isArray(v) ? v.join(' ') : String(v);
    if (fd.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) errors[fd.id] = 'Enter a valid email address, for example name@example.com.';
    if (fd.type === 'url' && !/^https?:\/\/.+\..+/.test(s)) errors[fd.id] = 'Enter a full web address starting with http:// or https://';
    if (fd.type === 'number' && isNaN(Number(s))) errors[fd.id] = 'Enter a number only.';
  });
  return errors;
}

function readValues(form, formEl) {
  const values = {};
  form.fields.forEach(fd => {
    if (fd.type === 'checkbox') values[fd.id] = $$('input[name="' + cssEsc(fd.id) + '"]:checked', formEl).map(i => i.value);
    else if (fd.type === 'radio') { const el = $('input[name="' + cssEsc(fd.id) + '"]:checked', formEl); values[fd.id] = el ? el.value : ''; }
    else { const el = $('[name="' + cssEsc(fd.id) + '"]', formEl); values[fd.id] = el ? el.value : ''; }
  });
  return values;
}

/* ============================================================
   AI GENERATION — real Gemini call with template fallback
   ============================================================ */
async function aiGenerate(prompt) {
  if (!prompt || !prompt.trim()) {
    toast('Describe the form you want first.', 'err');
    return;
  }
  const f = currentForm();
  if (!f) return;

  state.aiPrompt = prompt;
  state.aiBusy = true;
  render();

  try {
    const result = await api('/ai/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt })
    });

    f.title = result.title || 'Generated form';
    f.description = result.description || '';
    f.submitText = result.submitText || 'Submit';
    f.fields = (result.fields || []).map(x => ({
      id: x.id || uid(),
      type: FIELD_TYPES[x.type] ? x.type : 'text',
      label: x.label || '',
      placeholder: x.placeholder || '',
      help: x.help || '',
      required: !!x.required,
      options: Array.isArray(x.options) ? x.options.slice() : [],
      autocomplete: x.autocomplete || ''
    }));
    f.theme = f.theme || clone(DEFAULT_THEME);

    state.aiBusy = false;
    state.selectedFieldId = null;
    state.check = null;
    markDirty(f);
    render();
    toast('✨ Gemini generated ' + f.fields.length + ' fields.', 'ok');

  } catch (err) {
    console.warn('[AI] Gemini call failed, using template fallback:', err.message);

    const result = generateFormFromPrompt(prompt);
    f.title = result.title;
    f.description = result.description;
    f.submitText = result.submitText || f.submitText;
    f.fields = result.fields;
    f.theme = f.theme || clone(DEFAULT_THEME);

    state.aiBusy = false;
    state.selectedFieldId = null;
    state.check = null;
    markDirty(f);
    render();
    toast('AI unavailable — used local template instead. (' + err.message + ')', '');
  }
}

/* ============================================================
   ACTIONS
   ============================================================ */
async function newForm() {
  try {
    const form = await api('/forms', { method: 'POST', body: JSON.stringify({ title: 'Untitled form' }) });
    state.forms.unshift(form);
    state.currentFormId = form.id;
    state.builderTab = 'build';
    state.selectedFieldId = null;
    state.check = null;
    state.aiPrompt = '';
    state.view = 'builder';
    render();
  } catch (e) { toast('Could not create form: ' + e.message, 'err'); }
}

function openForm(id) {
  state.currentFormId = id; state.builderTab = 'build'; state.selectedFieldId = null; state.check = null; state.view = 'builder'; render();
}

function addField(type) {
  const f = currentForm(); if (!f) return;
  const defaults = {
    text: { label: 'Short answer' }, textarea: { label: 'Long answer' },
    email: { label: 'Email address', autocomplete: 'email' }, tel: { label: 'Phone number', autocomplete: 'tel' },
    number: { label: 'Number' }, date: { label: 'Date' }, url: { label: 'Website' },
    dropdown: { label: 'Choose an option', options: ['Option one', 'Option two', 'Option three'] },
    radio: { label: 'Select one', options: ['Option one', 'Option two'] },
    checkbox: { label: 'Select all that apply', options: ['Option one', 'Option two'] }
  }[type] || {};
  const fd = makeField(type, defaults);
  f.fields.push(fd);
  state.selectedFieldId = fd.id; state.check = null;
  markDirty(f); render();
  toast(FIELD_TYPES[type].label + ' field added.', 'ok');
}

function applyFix(kind) {
  const f = currentForm(); if (!f) return;
  const t = f.theme || DEFAULT_THEME;
  switch (kind) {
    case 'addTitle': f.title = 'Untitled form'; toast('Added a placeholder title — edit it.', 'ok'); break;
    case 'addDescription': f.description = 'Please complete all fields marked with an asterisk (*).'; toast('Added a description.', 'ok'); break;
    case 'darkenPrimary': f.theme.primary = darkenUntilContrast(t.primary, '#ffffff', 4.6); toast('Darkened the primary colour.', 'ok'); break;
    case 'fixTextContrast': f.theme.text = bestTextOn(t.bg); if (contrast(f.theme.text, t.bg) < 4.5) f.theme.text = '#111827'; toast('Adjusted the text colour.', 'ok'); break;
    case 'addHelp':
      f.fields.forEach(fd => {
        if (['date', 'number', 'url', 'textarea'].includes(fd.type) && !fd.help) {
          fd.help = fd.type === 'date' ? 'Use the date picker or type as DD/MM/YYYY.' : fd.type === 'number' ? 'Enter a number only, for example 42.' : fd.type === 'url' ? 'Include the full address, starting with https://' : 'Provide as much detail as you need.';
        }
      });
      toast('Added format hints.', 'ok'); break;
    case 'addAutocomplete': {
      const map = [[/full name|^name$|your name/i, 'name'], [/e-?mail/i, 'email'], [/phone|mobile|tel/i, 'tel'], [/date of birth|birth ?day/i, 'bday'], [/address/i, 'street-address'], [/organi[sz]ation|company|institution/i, 'organization'], [/url|website|portfolio|linkedin/i, 'url']];
      f.fields.forEach(fd => { if (fd.autocomplete) return; for (const [re, token] of map) if (re.test(fd.label || '')) { fd.autocomplete = token; break; } });
      toast('Added autocomplete purpose tokens.', 'ok'); break;
    }
    default: break;
  }
  state.check = runAccessibilityCheck(f); markDirty(f); render();
}

async function autoFixAll() {
  const f = currentForm(); if (!f) return;
  let n = 0;
  if (!f.title.trim()) { f.title = 'Untitled form'; n++; }
  if (!f.description.trim()) { f.description = 'Please complete all fields marked with an asterisk (*).'; n++; }
  if (contrast(f.theme.text, f.theme.bg) < 4.5) { f.theme.text = bestTextOn(f.theme.bg); n++; }
  if (contrast(bestTextOn(f.theme.primary), f.theme.primary) < 4.5) { f.theme.primary = darkenUntilContrast(f.theme.primary, '#ffffff', 4.6); n++; }
  f.fields.forEach(fd => {
    if (['date', 'number', 'url', 'textarea'].includes(fd.type) && !fd.help) {
      fd.help = fd.type === 'date' ? 'Use the date picker or type as DD/MM/YYYY.' : fd.type === 'number' ? 'Enter a number only, for example 42.' : fd.type === 'url' ? 'Include the full address, starting with https://' : 'Provide as much detail as you need.';
      n++;
    }
  });
  state.check = runAccessibilityCheck(f); markDirty(f); render();
  toast(n ? 'Applied ' + n + ' automatic fix' + (n === 1 ? '' : 'es') + '.' : 'Nothing could be fixed automatically.', n ? 'ok' : '');
}

async function togglePublish() {
  const f = currentForm(); if (!f) return;
  if (!f.published) {
    const c = runAccessibilityCheck(f); state.check = c;
    if (c.errors > 0) { state.builderTab = 'check'; render(); toast('Fix ' + c.errors + ' accessibility error(s) before publishing.', 'err'); return; }
  }
  f.published = !f.published;
  try {
    await api('/forms/' + f.id, { method: 'PUT', body: JSON.stringify({ published: f.published }) });
    render(); toast(f.published ? 'Form published — it is now live.' : 'Form unpublished.', 'ok');
  } catch (e) { f.published = !f.published; toast('Could not update: ' + e.message, 'err'); }
}

async function openPublic(formId) {
  const f = state.forms.find(x => x.id === formId);
  if (!f) { toast('Form not found', 'err'); return; }
  if (!f.published) { state.currentFormId = formId; state.builderTab = 'preview'; state.view = 'builder'; render(); toast('This form is a draft — showing preview. Publish to share.', ''); return; }
  try {
    const publicForm = await api('/forms/public/' + formId);
    state.publicForm = publicForm;
    state.publicFormId = formId;
    state.submitErrors = null; state.submitValues = null; state.submitted = false;
    state.view = 'public'; render(); window.scrollTo(0, 0);
  } catch (e) { toast('Could not load form: ' + e.message, 'err'); }
}

async function openResponses(formId) {
  await flushSaves();
  state.responsesFormId = formId;
  state.responseSearch = '';
  try {
    state.responses = await api('/responses?formId=' + encodeURIComponent(formId));
  } catch (e) { state.responses = []; toast('Could not load responses: ' + e.message, 'err'); }
  state.view = 'responses'; render();
}

async function deleteForm(id) {
  const f = state.forms.find(x => x.id === id);
  if (!f) return;
  if (!confirm('Delete “' + (f.title || 'Untitled') + '” and all of its responses? This cannot be undone.')) return;
  try {
    await api('/forms/' + id, { method: 'DELETE' });
    state.forms = state.forms.filter(x => x.id !== id);
    if (state.currentFormId === id) { state.currentFormId = null; state.view = 'dashboard'; }
    render(); toast('Form deleted.', 'ok');
  } catch (e) { toast('Delete failed: ' + e.message, 'err'); }
}

async function deleteResponse(id) {
  if (!confirm('Delete this response? This cannot be undone.')) return;
  try {
    await api('/responses/' + id, { method: 'DELETE' });
    state.responses = state.responses.filter(r => r.id !== id);
    const f = state.forms.find(x => x.id === state.responsesFormId);
    if (f && f.responseCount > 0) f.responseCount -= 1;
    render(); toast('Response deleted.', 'ok');
  } catch (e) { toast('Delete failed: ' + e.message, 'err'); }
}

async function clearAllData() {
  if (!confirm('Delete every form and response from the server? This cannot be undone.')) return;
  try {
    await api('/account/forms', { method: 'DELETE' });
    state.forms = []; state.responses = []; state.currentFormId = null;
    state.view = 'dashboard'; render();
    toast('All forms and responses deleted.', 'ok');
  } catch (e) { toast('Delete failed: ' + e.message, 'err'); }
}

function logout() {
  flushSaves();
  setToken(null);
  state.user = null; state.forms = []; state.responses = [];
  state.view = 'dashboard'; state.currentFormId = null; state.publicForm = null;
  render(); toast('Signed out.', 'ok');
}

async function submitPublicForm(formEl) {
  const form = state.publicForm; if (!form) return;
  const values = readValues(form, formEl);
  const errors = validateSubmission(form, values);
  if (Object.keys(errors).length) {
    state.submitErrors = errors; state.submitValues = values; render();
    toast('Please fix ' + Object.keys(errors).length + ' problem(s) below.', 'err');
    return;
  }
  try {
    await api('/responses', { method: 'POST', body: JSON.stringify({ formId: form.id, values }) });
    state.submitted = true; state.submitErrors = null; state.submitValues = null;
    render(); window.scrollTo(0, 0);
  } catch (e) { toast('Submission failed: ' + e.message, 'err'); }
}

async function copyLink() {
  const f = state.publicForm || currentForm();
  if (!f || !f.published) { toast('Publish the form first.', 'warn'); return; }
  const url = window.location.origin + '/#/form/' + f.id;
  try { await navigator.clipboard.writeText(url); toast('Link copied.', 'ok'); }
  catch { prompt('Copy this link:', url); }
}

/* ============================================================
   EVENT DELEGATION
   ============================================================ */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  try {
    if (action === 'auth-mode') { state.authMode = el.dataset.mode; render(); return; }
    if (action === 'nav') { flushSaves(); state.view = el.dataset.view; state.selectedFieldId = null; render(); return; }
    if (action === 'logout') { logout(); return; }
    if (action === 'new-form') { await newForm(); return; }
    if (action === 'edit-form') { openForm(el.dataset.id); return; }
    if (action === 'delete-form') { await deleteForm(el.dataset.id); return; }
    if (action === 'toggle-publish') { await togglePublish(); return; }
    if (action === 'view-responses') { await openResponses(el.dataset.id); return; }
    if (action === 'open-public') { await openPublic(el.dataset.id || state.currentFormId); return; }
    if (action === 'exit-public') {
      state.view = state.currentFormId ? 'builder' : 'dashboard';
      if (state.currentFormId) state.builderTab = 'build';
      state.publicForm = null; state.publicFormId = null; state.submitted = false;
      if (window.location.hash) window.location.hash = '';
      render(); return;
    }
    if (action === 'public-again') { state.submitted = false; state.submitErrors = null; state.submitValues = null; render(); return; }
    if (action === 'copy-link') { await copyLink(); return; }
    if (action === 'builder-tab') {
      state.builderTab = el.dataset.tab;
      if (el.dataset.tab === 'check') { const f = currentForm(); if (f) state.check = runAccessibilityCheck(f); }
      render(); return;
    }
    if (action === 'ai-suggest') { state.aiPrompt = el.dataset.prompt; await aiGenerate(el.dataset.prompt); return; }
    if (action === 'ai-generate') { const inp = $('#aiPrompt'); await aiGenerate(inp ? inp.value : state.aiPrompt); return; }
    if (action === 'add-field') { addField(el.dataset.type); return; }
    if (action === 'select-field') { state.selectedFieldId = el.dataset.id; render(); return; }
    if (action === 'deselect-field') { state.selectedFieldId = null; render(); return; }
    if (action === 'delete-field') {
      e.stopPropagation();
      const f = currentForm(); if (!f) return;
      f.fields = f.fields.filter(x => x.id !== el.dataset.id);
      if (state.selectedFieldId === el.dataset.id) state.selectedFieldId = null;
      state.check = null; markDirty(f); render(); toast('Field deleted.', 'ok'); return;
    }
    if (action === 'duplicate-field') {
      e.stopPropagation();
      const f = currentForm(); if (!f) return;
      const idx = f.fields.findIndex(x => x.id === el.dataset.id); if (idx < 0) return;
      const copy = clone(f.fields[idx]); copy.id = uid(); copy.label = copy.label ? copy.label + ' (copy)' : '';
      f.fields.splice(idx + 1, 0, copy);
      state.selectedFieldId = copy.id; state.check = null; markDirty(f); render(); return;
    }
    if (action === 'move-up' || action === 'move-down') {
      e.stopPropagation();
      const f = currentForm(); if (!f) return;
      const i = f.fields.findIndex(x => x.id === el.dataset.id);
      const j = action === 'move-up' ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= f.fields.length) return;
      const tmp = f.fields[i]; f.fields[i] = f.fields[j]; f.fields[j] = tmp;
      state.check = null; markDirty(f); render(); return;
    }
    if (action === 'add-option') {
      const f = currentForm(); if (!f) return;
      const fd = f.fields.find(x => x.id === state.selectedFieldId); if (!fd) return;
      fd.options.push('Option ' + (fd.options.length + 1)); state.check = null; markDirty(f); render(); return;
    }
    if (action === 'remove-option') {
      const f = currentForm(); if (!f) return;
      const fd = f.fields.find(x => x.id === state.selectedFieldId); if (!fd) return;
      fd.options.splice(Number(el.dataset.index), 1); state.check = null; markDirty(f); render(); return;
    }
    if (action === 'apply-preset') {
      const f = currentForm(); if (!f) return;
      f.theme.primary = el.dataset.primary; f.theme.bg = el.dataset.bg; f.theme.text = el.dataset.text;
      state.check = null; markDirty(f); render(); return;
    }
    if (action === 'run-check') { const f = currentForm(); if (f) { state.check = runAccessibilityCheck(f); render(); } return; }
    if (action === 'apply-fix') { applyFix(el.dataset.fix); return; }
    if (action === 'auto-fix') { await autoFixAll(); return; }
    if (action === 'delete-response') { await deleteResponse(el.dataset.id); return; }
    if (action === 'export-csv') { exportCSV(); return; }
    if (action === 'clear-data') { await clearAllData(); return; }
  } catch (err) { toast(err.message || 'Something went wrong', 'err'); }
});

function exportCSV() {
  const f = state.forms.find(x => x.id === state.responsesFormId);
  if (!f) return;
  const rows = state.responses;
  if (!rows.length) return;
  const cell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['Submitted'].concat(f.fields.map(x => x.label || 'Untitled'));
  const body = rows.map(r => [new Date(r.submittedAt).toISOString()]
    .concat(f.fields.map(fd => { const v = r.values[fd.id]; return Array.isArray(v) ? v.join('; ') : (v || ''); }))
    .map(cell).join(','));
  const csv = [head.map(cell).join(',')].concat(body).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (f.title || 'form').replace(/[^\w\-]+/g, '-').toLowerCase() + '-responses.csv';
  a.click(); URL.revokeObjectURL(a.href);
  toast('Exported ' + rows.length + ' response(s).', 'ok');
}

/* ============================================================
   INPUT BINDING
   ============================================================ */
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-bind]');
  if (!el) return;
  const path = el.dataset.bind;
  const f = currentForm();

  if (path === 'aiPrompt') { state.aiPrompt = el.value; return; }
  if (path === 'user.name') { state.user.name = el.value; return; }
  if (path === 'responseSearch') {
    state.responseSearch = el.value;
    const pos = el.selectionStart; render();
    const next = $('#respSearch');
    if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch (_) {} }
    return;
  }
  if (path === 'responsesFormId') { openResponses(el.value); return; }
  if (!f) return;

  if (path === 'form.title') { f.title = el.value; markDirty(f); return; }
  if (path === 'form.description') { f.description = el.value; markDirty(f); return; }
  if (path === 'form.submitText') { f.submitText = el.value; markDirty(f); return; }
  if (path === 'form.successMessage') { f.successMessage = el.value; markDirty(f); return; }

  if (path.startsWith('theme.')) {
    const key = path.split('.')[1];
    f.theme[key] = key === 'radius' ? Number(el.value) : el.value;
    if (key === 'radius') { const out = $('#radiusOut'); if (out) out.textContent = el.value + 'px'; }
    markDirty(f);
    if (key === 'font' || key === 'layout') { render(); return; }
    if (el.type === 'color' || el.type === 'range') { render(); return; }
    return;
  }

  if (path.startsWith('field.')) {
    const fd = f.fields.find(x => x.id === state.selectedFieldId); if (!fd) return;
    const key = path.split('.')[1];
    if (key === 'option') { fd.options[Number(el.dataset.index)] = el.value; markDirty(f); return; }
    if (key === 'required') { fd.required = el.checked; state.check = null; markDirty(f); render(); return; }
    if (key === 'type') {
      fd.type = el.value;
      if (OPTION_TYPES.includes(fd.type) && !fd.options.length) fd.options = ['Option one', 'Option two'];
      if (!OPTION_TYPES.includes(fd.type)) fd.options = [];
      state.check = null; markDirty(f); render(); return;
    }
    fd[key] = el.value; state.check = null; markDirty(f);
    if (key === 'label') {
      const item = $('.field-item[data-field-id="' + fd.id + '"] .fl');
      if (item) item.innerHTML = (esc(fd.label) || '<em>Untitled field</em>') + (fd.required ? ' <span class="req" aria-hidden="true">*</span>' : '');
    }
    return;
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'formTitleInput') {
    const f = currentForm(); if (!f) return;
    f.title = e.target.value; markDirty(f);
  }
});

/* ---- Drag and drop ---- */
document.addEventListener('dragstart', (e) => {
  const li = e.target.closest('.field-item[draggable]'); if (!li) return;
  state.dragId = li.dataset.fieldId; li.classList.add('dragging');
  try { e.dataTransfer.setData('text/plain', state.dragId); e.dataTransfer.effectAllowed = 'move'; } catch (_) {}
});
document.addEventListener('dragend', () => {
  state.dragId = null;
  $$('.field-item').forEach(li => li.classList.remove('dragging', 'drop-target'));
});
document.addEventListener('dragover', (e) => {
  const li = e.target.closest('.field-item[draggable]'); if (!li || !state.dragId) return;
  e.preventDefault(); $$('.field-item').forEach(x => x.classList.remove('drop-target'));
  if (li.dataset.fieldId !== state.dragId) li.classList.add('drop-target');
});
document.addEventListener('dragleave', (e) => {
  const li = e.target.closest('.field-item[draggable]'); if (li) li.classList.remove('drop-target');
});
document.addEventListener('drop', (e) => {
  const li = e.target.closest('.field-item[draggable]'); if (!li || !state.dragId) return;
  e.preventDefault();
  const f = currentForm(); if (!f) return;
  const from = f.fields.findIndex(x => x.id === state.dragId);
  const to = f.fields.findIndex(x => x.id === li.dataset.fieldId);
  if (from > -1 && to > -1 && from !== to) {
    const [item] = f.fields.splice(from, 1); f.fields.splice(to, 0, item);
    state.check = null; markDirty(f);
  }
  state.dragId = null; render();
});

/* ============================================================
   SUBMIT
   ============================================================ */
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'authForm') {
    e.preventDefault();
    const fd = new FormData(e.target);
    const email = String(fd.get('email') || '').trim().toLowerCase();
    const pass = String(fd.get('password') || '');
    const name = String(fd.get('name') || '').trim();
    const errEl = $('#authError');
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { errEl.textContent = 'Enter a valid email address.'; return; }
    if (pass.length < 6) { errEl.textContent = 'Password must be at least 6 characters.'; return; }
    try {
      const endpoint = state.authMode === 'signup' ? '/auth/register' : '/auth/login';
      const body = state.authMode === 'signup' ? { name, email, password: pass } : { email, password: pass };
      const { token, user } = await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
      setToken(token);
      state.user = user;
      try { state.forms = await api('/forms'); } catch { state.forms = []; }
      state.view = 'dashboard'; render();
      toast('Welcome, ' + user.name.split(' ')[0] + '!', 'ok');
    } catch (err) { errEl.textContent = err.message; }
    return;
  }
  const formEl = e.target.closest('form[data-form-id]');
  if (formEl) {
    e.preventDefault();
    if (formEl.dataset.mode === 'preview') { toast('This is a preview — publish to collect real responses.', ''); return; }
    if (formEl.dataset.mode === 'public') { await submitPublicForm(formEl); return; }
  }
});

/* ============================================================
   RENDER — root orchestrator
   ============================================================ */
function render() {
  const app = $('#app');
  if (!app) {
    console.error('[render] #app element not found');
    return;
  }
  app.innerHTML = '';

  if (state.view === 'public') {
    app.appendChild(renderPublic());
    return;
  }
  if (!state.user) {
    app.appendChild(renderAuth());
    return;
  }
  app.appendChild(renderShell());
}

/* ============================================================
   INIT — public form deep-link, session restore, error card
   ============================================================ */
function getPublicFormIdFromUrl() {
  const m = window.location.hash.match(/^#\/form\/([a-z0-9-]+)$/i);
  return m ? m[1] : null;
}

async function init() {
  try {
    const publicId = getPublicFormIdFromUrl();
    if (publicId) {
      try {
        state.publicForm = await api('/forms/public/' + publicId);
        state.publicFormId = publicId;
        state.view = 'public';
        render();
        return;
      } catch (e) {
        console.warn('[init] public form not found:', e.message);
        if (window.location.hash) window.location.hash = '';
      }
    }

    if (getToken()) {
      try {
        const { user } = await api('/auth/me');
        state.user = user;
        state.forms = await api('/forms');
      } catch (e) {
        console.warn('[init] clearing stale token:', e.message);
        setToken(null);
        state.user = null;
        state.forms = [];
      }
    }

    render();
  } catch (err) {
    console.error('[init] fatal:', err);
    $('#app').innerHTML = `
      <div style="min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;padding:24px;background:#f5f6fb">
        <div style="max-width:540px;background:#fff;border:1px solid #f5cccc;border-radius:14px;padding:28px;box-shadow:0 10px 30px rgba(16,24,40,.08)">
          <h1 style="font-size:20px;color:#b91c1c;margin:0 0 8px">Could not start AccessiForm</h1>
          <p style="color:#5c6579;margin:0 0 16px"><strong>${esc(err.message || String(err))}</strong></p>
          <ol style="font-size:13.5px;color:#5c6579;padding-left:20px;margin:0 0 18px;line-height:1.7">
            <li>Is the server running? Check the terminal for <code style="background:#f5f6fb;padding:2px 6px;border-radius:4px">🚀 AccessiForm → http://localhost:5000</code></li>
            <li>Are you on <code style="background:#f5f6fb;padding:2px 6px;border-radius:4px">http://localhost:5000</code> (not <code>file://</code>)?</li>
            <li>Open DevTools → Console for the full error.</li>
          </ol>
          <button onclick="localStorage.clear(); location.reload()"
            style="background:#4f46e5;color:#fff;border:0;padding:10px 18px;border-radius:9px;font-weight:600;cursor:pointer">
            Clear session &amp; reload
          </button>
        </div>
      </div>`;
  }
}

/* ============================================================
   BOOT
   ============================================================ */
$('#app').innerHTML = '<div style="min-height:100vh;display:grid;place-items:center;color:#5c6579;font-family:system-ui,sans-serif">Loading…</div>';
init();