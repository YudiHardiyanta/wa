import mysql from 'mysql2/promise';

function safeUsername(value) {
  const cleaned = String(value || '').trim().replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-').replace(/\s+/g, ' ').replace(/^\.+$/, '').replace(/[. ]+$/g, '').slice(0, 80);
  return cleaned || 'pengguna';
}

function identityFor(message) {
  // author adalah pengirim asli dalam grup; from dipakai pada chat pribadi.
  return message.author || message.from || 'tidak-diketahui@c.us';
}

export class WaUserDatabase {
  constructor(config) {
    this.pool = mysql.createPool({
      ...config,
      waitForConnections: true,
      connectionLimit: config.connectionLimit || 5,
      charset: 'utf8mb4'
    });
    this.ready = null;
  }

  async initialize() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS wa_users (
      wa_id VARCHAR(128) PRIMARY KEY,
      username VARCHAR(255) NOT NULL UNIQUE,
      display_name VARCHAR(255) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  }

  async usernameFor(message) {
    await this.ensureReady();
    const waId = identityFor(message);
    const existing = await this.findByWaId(waId);
    if (existing) return { waId, username: existing.username };

    let displayName = '';
    try {
      const contact = await message.getContact();
      displayName = contact?.pushname || contact?.name || contact?.shortName || contact?.number || '';
    } catch (error) {
      console.warn(`Nama kontak untuk ${waId} tidak tersedia: ${error.message}`);
    }
    const base = safeUsername(displayName || waId.split('@')[0]);
    for (;;) {
      const username = await this.availableUsername(base);
      try {
        await this.pool.execute(
          'INSERT INTO wa_users (wa_id, username, display_name) VALUES (?, ?, ?)',
          [waId, username, displayName || null]
        );
        console.log(`Mapping pengguna Ekia dibuat: ${username} -> ${waId}`);
        return { waId, username };
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;

        // Pesan dari pengguna sama dapat diproses bersamaan. Gunakan mapping
        // yang dibuat proses lain; jika username yang bentrok, coba lagi.
        const concurrentMapping = await this.findByWaId(waId);
        if (concurrentMapping) return { waId, username: concurrentMapping.username };
      }
    }
  }

  async ensureReady() {
    this.ready ||= this.initialize();
    await this.ready;
  }

  async findByWaId(waId) {
    const [rows] = await this.pool.execute(
      'SELECT wa_id, username FROM wa_users WHERE wa_id = ?',
      [waId]
    );
    return rows[0];
  }

  async availableUsername(base) {
    for (let suffix = 1; ; suffix += 1) {
      const candidate = suffix === 1 ? base : `${base}-${suffix}`;
      const [rows] = await this.pool.execute(
        'SELECT 1 FROM wa_users WHERE username = ? LIMIT 1',
        [candidate]
      );
      if (rows.length === 0) return candidate;
    }
  }

  async close() {
    await this.pool.end();
  }
}
