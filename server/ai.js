const { GoogleGenAI } = require('@google/genai');
const crypto = require('crypto');

const MODEL = 'gemini-3.8-flash';                 // replaces gemini-2.0-flash
const VALID_TYPES = ['text', 'textarea', 'email', 'tel', 'number', 'date', 'url', 'dropdown', 'radio', 'checkbox'];
const OPTION_TYPES = ['dropdown', 'radio', 'checkbox'];

/* JSON schema the model must follow — enforced by response_format */
const FORM_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    submitText: { type: 'string' },
    fields: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: VALID_TYPES },
          label: { type: 'string' },
          placeholder: { type: 'string' },
          help: { type: 'string' },
          required: { type: 'boolean' },
          options: { type: 'array', items: { type: 'string' } },
          autocomplete: { type: 'string' }
        },
        required: ['type', 'label', 'required']
      }
    }
  },
  required: ['title', 'description', 'submitText', 'fields']
};

const SYSTEM_INSTRUCTION = `You design accessible online forms.
Return a form matching the schema. Rules:
- Every field must have a clear label. Never use the placeholder as a label.
- required=true only for fields the user must genuinely provide.
- Use help text for date, number, url and textarea fields.
- Use autocomplete tokens for name, email, phone, date of birth, address, organisation and URL fields.
- options is required for dropdown, radio and checkbox fields, and must be empty otherwise.
- Do not include fields that are irrelevant to the request.`;

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(8).toString('hex');
}

async function generateForm(prompt) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not set on the server');
  }
  if (!prompt || !prompt.trim()) {
    throw new Error('prompt is required');
  }

  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

  let interaction;
  try {
    interaction = await client.interactions.create({
      model: MODEL,
      input: 'User request: ' + prompt.trim(),
      system_instruction: SYSTEM_INSTRUCTION,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: FORM_SCHEMA
      },
      store: false                                    // no server-side retention
    });
  } catch (e) {
    throw new Error('Gemini API error: ' + (e.message || 'unknown'));
  }

  let raw = (interaction.output_text || '').trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Gemini returned non-JSON output');
  }

  /* ---- normalise + defensive validation ---- */
  const title = typeof parsed.title === 'string' && parsed.title.trim()
    ? parsed.title.trim()
    : 'Generated form';
  const description = typeof parsed.description === 'string' ? parsed.description : '';
  const submitText = typeof parsed.submitText === 'string' && parsed.submitText.trim()
    ? parsed.submitText
    : 'Submit';

  const fields = Array.isArray(parsed.fields)
    ? parsed.fields
        .filter(f => f && VALID_TYPES.includes(f.type))
        .map(f => ({
          id: typeof f.id === 'string' && f.id ? f.id : uid(),
          type: f.type,
          label: String(f.label || '').trim(),
          placeholder: String(f.placeholder || '').trim(),
          help: String(f.help || '').trim(),
          required: !!f.required,
          options: OPTION_TYPES.includes(f.type) && Array.isArray(f.options)
            ? f.options.map(String).filter(Boolean)
            : [],
          autocomplete: String(f.autocomplete || '').trim()
        }))
        .filter(f => f.label)
    : [];

  if (fields.length === 0) {
    throw new Error('Gemini returned no usable fields');
  }

  return { title, description, submitText, fields };
}

module.exports = { generateForm };