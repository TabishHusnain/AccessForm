const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name:     { type: String, required: true, trim: true },
  email:    { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  password: { type: String, required: true }
}, { timestamps: true });
userSchema.set('toJSON', {
  transform: (_, ret) => {
    ret.id = ret._id.toString();
    delete ret._id; delete ret.__v; delete ret.password;
    return ret;
  }
});

const fieldSchema = new mongoose.Schema({
  id:           { type: String, required: true },
  type:         { type: String, required: true },
  label:        { type: String, default: '' },
  placeholder:  { type: String, default: '' },
  help:         { type: String, default: '' },
  required:     { type: Boolean, default: false },
  options:      { type: [String], default: [] },
  autocomplete: { type: String, default: '' }
}, { _id: false });

const themeSchema = new mongoose.Schema({
  primary: { type: String, default: '#4f46e5' },
  bg:      { type: String, default: '#ffffff' },
  text:    { type: String, default: '#111827' },
  font:    { type: String, default: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif' },
  layout:  { type: String, default: 'one' },
  radius:  { type: Number, default: 10 }
}, { _id: false });

const formSchema = new mongoose.Schema({
  owner:          { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title:          { type: String, default: 'Untitled form' },
  description:    { type: String, default: '' },
  submitText:     { type: String, default: 'Submit' },
  successMessage: { type: String, default: 'Thank you — your response has been recorded.' },
  fields:         { type: [fieldSchema], default: [] },
  theme:          { type: themeSchema, default: () => ({}) },
  published:      { type: Boolean, default: false }
}, { timestamps: true });
formSchema.set('toJSON', {
  transform: (_, ret) => {
    ret.id = ret._id.toString();
    delete ret._id; delete ret.__v;
    return ret;
  }
});

const responseSchema = new mongoose.Schema({
  formId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Form', required: true, index: true },
  values:      { type: mongoose.Schema.Types.Mixed, required: true },
  submittedAt: { type: Date, default: Date.now },
  ip:          { type: String }
});
responseSchema.set('toJSON', {
  transform: (_, ret) => {
    ret.id = ret._id.toString();
    delete ret._id; delete ret.__v;
    return ret;
  }
});

module.exports = {
  User:     mongoose.model('User', userSchema),
  Form:     mongoose.model('Form', formSchema),
  Response: mongoose.model('Response', responseSchema)
};