import mysql from 'mysql2/promise';

export class SuratDatabase {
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
    await this.pool.query(`CREATE TABLE IF NOT EXISTS surat_masuk (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      pengirim_surat VARCHAR(500) NOT NULL,
      perihal_surat TEXT NOT NULL,
      tanggal_surat DATE NOT NULL,
      path_nextcloud VARCHAR(1500) NOT NULL,
      nama_file VARCHAR(500) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_surat_tanggal (tanggal_surat),
      INDEX idx_surat_pengirim (pengirim_surat(191))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  }

  async save({ sender, subject, date, nextcloudPath, filename }) {
    this.ready ||= this.initialize();
    await this.ready;
    await this.pool.execute(
      `INSERT INTO surat_masuk (pengirim_surat, perihal_surat, tanggal_surat, path_nextcloud, nama_file)
       VALUES (?, ?, ?, ?, ?)`,
      [sender, subject, date, nextcloudPath, filename]
    );
  }
}
