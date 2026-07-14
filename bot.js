const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const db = require('./db');

// Chromium flags required to run Puppeteer in a container (no sandbox available)
const PUPPETEER_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-accelerated-2d-canvas',
  '--no-first-run',
  '--no-zygote',
  '--disable-gpu',
];

// A real desktop Chrome UA — WhatsApp Web is picky about this during pairing,
// the default Puppeteer/headless UA gets flagged and the phone shows "Could not connect".
const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function createBot(io) {
  const client = new Client({
    authStrategy: new LocalAuth({ dataPath: 'data/sessions' }),
    userAgent: DESKTOP_USER_AGENT,
    puppeteer: {
      headless: true,
      args: PUPPETEER_ARGS,
      executablePath: process.env.CHROME_PATH || undefined,
    },
  });

  let status = { connected: false, qr: null, pairCode: null };

  client.on('qr', async (qr) => {
    status.qr = await qrcode.toDataURL(qr);
    status.connected = false;
    io.emit('qr', status.qr);
  });

  client.on('ready', () => {
    status.connected = true;
    status.qr = null;
    io.emit('ready');
    console.log('WhatsApp client ready');
  });

  client.on('disconnected', (reason) => {
    status.connected = false;
    io.emit('disconnected', reason);
    console.log('WhatsApp client disconnected:', reason);
  });

  // Handle incoming messages / commands
  client.on('message', async (msg) => {
    const body = (msg.body || '').trim();
    const lower = body.toLowerCase();

    const messages = db.messages.all();
    messages[Date.now().toString()] = {
      from: msg.from,
      message: body,
      timestamp: new Date().toISOString(),
      direction: 'incoming',
    };
    db.messages.save(messages);

    if (lower === '.menu' || lower === '/menu') {
      await msg.reply(
        'Bot Menu\n' +
        '------------------\n' +
        '.menu - Show this menu\n' +
        '/status - Check bot status\n' +
        '/logs - View recent messages\n'
      );
    } else if (lower === '/status') {
      await msg.reply(`Bot status: ${status.connected ? 'Connected' : 'Disconnected'}`);
    } else if (lower === '/logs') {
      const all = db.messages.all();
      const recent = Object.values(all).slice(-5)
        .map(m => `${m.timestamp}: ${m.message}`).join('\n');
      await msg.reply(recent || 'No recent messages.');
    }
  });

  async function sendMessage(number, text) {
    const chatId = number.replace(/[^\d]/g, '') + '@c.us';
    const result = await client.sendMessage(chatId, text);

    const messages = db.messages.all();
    messages[Date.now().toString()] = {
      to: number,
      message: text,
      timestamp: new Date().toISOString(),
      status: 'sent',
      direction: 'outgoing',
    };
    db.messages.save(messages);

    return result;
  }

  async function sendMedia(number, filePath, caption) {
    const chatId = number.replace(/[^\d]/g, '') + '@c.us';
    const media = MessageMedia.fromFilePath(filePath);
    return client.sendMessage(chatId, media, { caption });
  }

  async function requestPairingCode(phoneNumber) {
    // phoneNumber must be full international number without leading +
    // Second arg forces the "linked as a computer" pairing flow (Chrome desktop),
    // which is what stops WhatsApp from immediately dropping the link as unrecognized.
    const code = await client.requestPairingCode(phoneNumber.replace(/[^\d]/g, ''), true);
    status.pairCode = code;
    return code;
  }

  client.initialize();

  return {
    client,
    getStatus: () => status,
    sendMessage,
    sendMedia,
    requestPairingCode,
  };
}

module.exports = { createBot };
