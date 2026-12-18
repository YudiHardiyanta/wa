# WhatsApp Web.js

Prasyarat: Node.js 26 (sudah terdeteksi sebagai `v26.13.1`) dan Google Chrome/Chromium. Bot memakai Chrome sistem jika ditemukan di lokasi standar; pada Windows lokasi `Program Files` dan `Program Files (x86)` diperiksa otomatis.

Jika Chrome dipasang di lokasi lain, isi `PUPPETEER_EXECUTABLE_PATH` di `.env` dengan path executable. Alternatifnya, instal Chrome yang cocok dengan versi Puppeteer melalui `npm.cmd exec puppeteer -- browsers install chrome`.

```powershell
cd wa
Copy-Item .env.example .env
npm.cmd install
npm.cmd start
```

Saat pertama kali dijalankan, pindai QR di terminal dari WhatsApp: **Setelan/Pengaturan > Perangkat tertaut > Tautkan perangkat**. Sesi akan tersimpan lokal di `.wwebjs_auth`.

## Jika muncul `Waiting failed: 30000ms exceeded`

Konfigurasi bawaan sekarang menetapkan `WA_AUTH_TIMEOUT_MS=120000` (dua menit), sehingga restart aplikasi setelah memperbarui `.env`:

```powershell
npm.cmd start
```

Pastikan koneksi ke `web.whatsapp.com` tidak diblokir VPN, proxy, firewall, atau ekstensi browser. Jika masih terjadi, ubah `HEADLESS=false` untuk melihat halaman Chromium dan tutup proses Chrome lama yang mungkin memakai profil sesi tersebut. Jangan hapus `.wwebjs_auth` kecuali memang ingin menautkan ulang akun.

Untuk pengembangan dengan restart otomatis:

```powershell
npm.cmd run dev
```

Pesan masuk `!hai` akan dibalas `hai`. Ubah handler `message_create` pada `src/index.js` untuk menambahkan logika bot.

Logika Ekia berada di `src/skills/ekia/ekia.js` dan template laporan di `src/skills/ekia/format.docx`; `src/index.js` hanya mendaftarkan event WhatsApp dan memanggil handler skill tersebut.

Kirim `!ekia` untuk memulai percakapan pembuatan laporan. Bot meminta kegiatan, waktu, pelaksanaan, rencana tindak lanjut, lalu bukti foto/dokumen. Ketik `!batal` untuk membatalkan, `!skip` untuk waktu baku atau RTL kosong, dan `!selesai` setelah semua bukti diunggah. Bukti disimpan pada `ekia/<username>/<tahun>/<bulan>/<tanggal>/<kegiatan>/bukti/`; laporan DOCX dibuat dari `format.docx` pada folder kegiatan. Bukti gambar disematkan ke laporan DOCX; video dan dokumen lain hanya disimpan/diunggah dalam subfolder `bukti`. Ekia menerima gambar, video, PDF, Word, Excel, dan PowerPoint; gambar dikonversi ke WebP hanya bila ukurannya lebih kecil. File skrip, kode sumber, dan executable—misalnya `.php`, `.js`, `.py`, `.sh`, `.exe`—ditolak.

Untuk menyimpan lampiran kegiatan tanpa membuat laporan, kirim file pertama bersama `!ekia1 nama-kegiatan`. Lampiran berikutnya dari pengirim yang sama akan dikumpulkan selama `EKIA_ALBUM_WINDOW_MS` (bawaan 15 detik). File pemrograman dan executable ditolak; lampiran lainnya disimpan apa adanya, sementara gambar dapat dikompres. Setelah seluruh lampiran berhasil diunggah, bot mengirim tautan public share kegiatan dan menghapus salinan lokal. Jika satu unggahan gagal, folder lokal dipertahankan. Alur laporan `!ekia` menerapkan pembersihan lokal yang sama setelah seluruh bukti dan DOCX berhasil diunggah.

Setiap PDF yang diterima bot diperiksa untuk metadata surat. Jika pengirim, perihal, dan tanggal surat berhasil dikenali, PDF diunggah ke Nextcloud pada `surat/<pengirim>/<tahun>/<tanggal>_<nama-file>`, lalu metadata dan path Nextcloud dicatat di tabel MySQL `surat_masuk`; bot membalas dengan link share. PDF lain dilewatkan tanpa balasan oleh pencatat surat. PDF hasil pindai tanpa teks yang dapat diseleksi belum didukung.

> whatsapp-web.js memakai otomasi WhatsApp Web; penggunaan akun harus mematuhi ketentuan WhatsApp.

## Struktur Ekia dan Nextcloud

Lampiran disimpan sebagai `ekia/<username>/<tahun>/<bulan>/<tanggal>/<kegiatan>/`. Saat akun WhatsApp pertama kali memulai `!ekia`, nama kontaknya dipetakan permanen ke WhatsApp ID dalam MySQL (tabel `wa_users`), sehingga perubahan nama kontak tidak membuat folder pengguna baru. Buat terlebih dahulu database yang diisi pada `MYSQL_DATABASE`, lalu isi `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, dan `MYSQL_PASSWORD` di `.env`. Tabel akan dibuat otomatis saat bot pertama kali menyimpan bukti atau membuat laporan.

Untuk mengunggah ke Nextcloud melalui WebDAV, isi `NEXTCLOUD_URL`, `NEXTCLOUD_USERNAME`, dan `NEXTCLOUD_APP_PASSWORD` di `.env`, lalu set `NEXTCLOUD_ENABLED=true`. Gunakan *app password* Nextcloud. Target upload mengikuti `NEXTCLOUD_BASE_PATH/<username>/<tahun>/<bulan>/<tanggal>/<kegiatan>/`, dengan bukti pada subfolder `bukti/`. Setelah laporan berhasil diunggah, bot membuat tautan publik baca-saja untuk folder kegiatan dan mengirimkannya ke pengguna (`NEXTCLOUD_PUBLIC_SHARE=true`). Jika Nextcloud membalas `423 Locked`, aplikasi mencoba lagi sampai `NEXTCLOUD_RETRY_ATTEMPTS` kali (bawaan: 3) dengan jeda eksponensial dari `NEXTCLOUD_RETRY_DELAY_MS` (bawaan: 2000 ms). Setelah itu, file lokal tetap tersimpan dan upload tersebut dilewati.
