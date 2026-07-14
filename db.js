const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');

function ensureFile(file, defaultValue) {
  const full = path.join(DATA_DIR, file);
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(full)) fs.writeFileSync(full, JSON.stringify(defaultValue, null, 2));
  return full;
}

function readJSON(file) {
  const full = ensureFile(file, {});
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    return {};
  }
}

function writeJSON(file, data) {
  const full = ensureFile(file, {});
  fs.writeFileSync(full, JSON.stringify(data, null, 2));
}

module.exports = {
  users: {
    all: () => readJSON('users.json'),
    save: (data) => writeJSON('users.json', data),
  },
  keys: {
    all: () => readJSON('keys.json'),
    save: (data) => writeJSON('keys.json', data),
  },
  messages: {
    all: () => readJSON('messages.json'),
    save: (data) => writeJSON('messages.json', data),
  },
};
