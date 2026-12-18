import 'dotenv/config';
import { existsSync } from 'node:fs';
import qrcode from 'qrcode-terminal';
import pkg from 'whatsapp-web.js';
import { handleEkiaMessage } from './skills/ekia/ekia.js';
import { handleEkiaAttachmentMessage } from './skills/ekia/legacy-attachment.js';
import { handleSuratMessage } from './skills/surat/surat.js';

const { Client, LocalAuth } = pkg;

const headless = process.env.HEADLESS !== 'false';
const systemChromePaths = process.platform === 'win32'
  ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
    ]
  : process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH
  || systemChromePaths.find((path) => existsSync(path));
const authTimeoutMs = Number.parseInt(process.env.WA_AUTH_TIMEOUT_MS || '120000', 10);

const client = new Client({
  // WhatsApp Web kadang membutuhkan lebih dari 30 detik pada pemuatan pertama.
  authTimeoutMs: Number.isFinite(authTimeoutMs) ? authTimeoutMs : 120000,
  authStrategy: new LocalAuth({
    clientId: process.env.WA_CLIENT_ID || 'bot-utama',
    dataPath: '.wwebjs_auth'
  }),
  puppeteer: {
    headless,
    executablePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  }
});

client.on('qr', (qr) => {
  console.log('Scan QR berikut melalui WhatsApp > Perangkat tertaut:');
  qrcode.generate(qr, { small: true });
});

client.on('authenticated', () => console.log('Autentikasi berhasil.'));
client.on('ready', () => console.log('Klien WhatsApp siap.'));
client.on('auth_failure', (message) => console.error('Autentikasi gagal:', message));
client.on('disconnected', (reason) => console.warn('Klien terputus:', reason));

client.on('message_create', async (message) => {
  // Perintah juga boleh diketik dari akun WhatsApp yang menjalankan bot.

  if (message.body.trim().toLowerCase() === '!hai') {
    await message.reply('hai');
    return;
  }

  if (await handleSuratMessage(message)) return;
  if (await handleEkiaAttachmentMessage(message)) return;
  await handleEkiaMessage(message);
});

await client.initialize();
