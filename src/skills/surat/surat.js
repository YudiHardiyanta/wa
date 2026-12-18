import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { NextcloudUploader } from '../../services/nextcloud.js';
import { SuratDatabase } from '../../services/surat-database.js';

const nextcloud = new NextcloudUploader();
const database = new SuratDatabase({
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number.parseInt(process.env.MYSQL_PORT || '3306', 10),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'waweb',
  connectionLimit: Number.parseInt(process.env.MYSQL_CONNECTION_LIMIT || '5', 10)
});
const MONTHS = new Map([
  ['januari', '01'], ['februari', '02'], ['maret', '03'], ['april', '04'], ['mei', '05'], ['juni', '06'],
  ['juli', '07'], ['agustus', '08'], ['september', '09'], ['oktober', '10'], ['november', '11'], ['desember', '12']
]);
const WEEKDAYS = /^(?:senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu)$/i;

function safeSegment(value, fallback) {
  const clean = String(value || '').trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+$/, '')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);
  return clean || fallback;
}

async function pdfLines(buffer) {
  const pdf = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo += 1) {
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      const rows = [];
      for (const item of content.items) {
        if (!item.str?.trim()) continue;
        const y = item.transform[5];
        let row = rows.find((candidate) => Math.abs(candidate.y - y) < 2.5);
        if (!row) {
          row = { y, cells: [] };
          rows.push(row);
        }
        row.cells.push({ x: item.transform[4], text: item.str.trim() });
      }
      const sortedRows = rows.sort((a, b) => b.y - a.y);
      const gaps = sortedRows.slice(1).map((row, index) => sortedRows[index].y - row.y).filter((gap) => gap > 0);
      const orderedGaps = [...gaps].sort((a, b) => a - b);
      const medianGap = orderedGaps.length ? orderedGaps[Math.floor(orderedGaps.length / 2)] : 0;
      const pageLines = [];
      for (let index = 0; index < sortedRows.length; index += 1) {
        if (index > 0 && medianGap > 0 && sortedRows[index - 1].y - sortedRows[index].y > medianGap * 1.6) pageLines.push('');
        pageLines.push(sortedRows[index].cells.sort((a, b) => a.x - b.x).map((cell) => cell.text).join(' ').replace(/\s+/g, ' ').trim());
      }
      pages.push(pageLines);
    }
    return pages;
  } finally {
    // API PDFDocumentProxy berbeda antarversi pdfjs-dist; cleanup opsional.
    if (typeof pdf.destroy === 'function') await pdf.destroy();
  }
}

function parseDate(lines) {
  const candidates = [];
  for (let pageIndex = 0; pageIndex < lines.length; pageIndex += 1) {
    for (let lineIndex = 0; lineIndex < lines[pageIndex].length; lineIndex += 1) {
      const line = lines[pageIndex][lineIndex];
      const regex = /(?:\b([\p{L}. ]{2,40}),\s*)?(\d{1,2})\s+(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+(\d{4})/giu;
      for (const match of line.matchAll(regex)) {
        let score = 0;
        if (match[1] && !WEEKDAYS.test(match[1].trim())) score += 10;
        if (/\bNomor\b/i.test(line)) score += 5;
        if (/\b(?:B|UND)-\d+\//i.test(line)) score += 8;
        if (/^Tanggal\s*:/i.test(line)) score += 12;
        if (pageIndex === 0 && lineIndex < 20) score += 2;
        candidates.push({ score, order: pageIndex * 10000 + lineIndex, date: `${match[4]}-${MONTHS.get(match[3].toLowerCase())}-${match[2].padStart(2, '0')}` });
      }
      for (const match of line.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g)) {
        let score = /\bNomor\b/i.test(line) ? 5 : 0;
        if (pageIndex === 0 && lineIndex < 20) score += 2;
        candidates.push({ score, order: pageIndex * 10000 + lineIndex, date: `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  return candidates[0]?.date || null;
}

function parseSubject(lines) {
  for (const page of lines) {
    const start = page.findIndex((line) => /^Hal\s*:/i.test(line));
    if (start < 0) continue;
    const parts = [page[start].replace(/^Hal\s*:\s*/i, '').trim()];
    for (let index = start + 1; index < page.length && !/^Yth\.?\b/i.test(page[index]); index += 1) {
      if (!page[index]) break;
      if (/^(?:Nomor|Sifat|Lampiran)\s*:/i.test(page[index])) break;
      parts.push(page[index]);
    }
    const subject = parts.join(' ').replace(/\s+/g, ' ').trim().replace(/^(?::\s*)+/, '');
    if (subject) return subject.slice(0, 2000);
  }
  return null;
}

function parseSender(allText, firstPage) {
  const upper = allText.toLocaleUpperCase('id-ID');
  const headerLines = [];
  for (const line of firstPage) {
    if (/\b(?:JLN\.?|JALAN|TELP\.?|FAX|HOMEPAGE|EMAIL)\b/i.test(line)) break;
    headerLines.push(line);
  }
  const header = headerLines.join(' ');
  if (/BADAN\s+PUSAT\s+STATISTIK/i.test(header)) {
    const province = header.match(/PROVINSI\s+([A-Z]+(?:\s+[A-Z]+){0,3})/i);
    const sender = `Badan Pusat Statistik${province ? ` Provinsi ${province[1].toLocaleLowerCase('id-ID').replace(/\b\p{L}/gu, (letter) => letter.toLocaleUpperCase('id-ID'))}` : ''}`;
    return sender;
  }
  const bpsMention = upper.match(/BADAN\s+PUSAT\s+STATISTIK\s+PROVINSI\s+([A-Z]+(?:\s+[A-Z]+){0,3}?)(?=\s*[,.;\n]|$)/);
  if (bpsMention) return `Badan Pusat Statistik Provinsi ${bpsMention[1].toLocaleLowerCase('id-ID').replace(/\b\p{L}/gu, (letter) => letter.toLocaleUpperCase('id-ID'))}`;
  if (/UNIVERSITAS\s+BRAWIJAYA/.test(upper)) {
    return /FAKULTAS\s+ILMU\s+SOSIAL\s+DAN\s+ILMU\s+POLITIK/.test(upper)
      ? 'Universitas Brawijaya - Fakultas Ilmu Sosial dan Ilmu Politik'
      : 'Universitas Brawijaya';
  }
  if (/LPS\.GO\.ID|LEMBAGA\s+PENJAMIN\s+SIMPANAN/.test(upper)) return 'Lembaga Penjamin Simpanan';

  const institution = header.match(/(?:KEMENTERIAN|PEMERINTAH|BADAN|DINAS|UNIVERSITAS|LEMBAGA)\b[^\n]{2,180}/i);
  return institution?.[0].trim().replace(/\s+/g, ' ') || null;
}

function metadataFrom(lines) {
  const allText = lines.flat().join('\n');
  return {
    sender: parseSender(allText, lines[0] || []),
    subject: parseSubject(lines),
    date: parseDate(lines)
  };
}

/** Menyimpan surat PDF, mengambil metadata teksnya, dan merekam metadata di MySQL. */
export async function handleSuratMessage(message) {
  const command = /^!surat(?:\s|$)/i.test(message.body.trim());
  if (!command) return false;
  if (!message.hasMedia) {
    await message.reply('Gunakan !surat dengan melampirkan file PDF pada pesan yang sama.');
    return true;
  }

  let pdf;
  let uploadedPath = null;
  let shareUrl = null;
  try {
    const media = await message.downloadMedia();
    if (!media || (media.mimetype !== 'application/pdf' && path.extname(media.filename || '').toLowerCase() !== '.pdf')) {
      await message.reply('Lampiran !surat harus berupa PDF.');
      return true;
    }
    pdf = Buffer.from(media.data, 'base64');
    if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      await message.reply('File lampiran bukan PDF yang valid.');
      return true;
    }

    const meta = metadataFrom(await pdfLines(pdf));
    const missing = [!meta.sender && 'pengirim surat', !meta.subject && 'perihal surat', !meta.date && 'tanggal surat'].filter(Boolean);
    if (missing.length) {
      await message.reply(`Metadata surat belum dapat dibaca dengan pasti (${missing.join(', ')}). PDF belum disimpan. Pastikan PDF berisi teks yang dapat diseleksi.`);
      return true;
    }

    let filename = safeSegment(media.filename ? path.basename(media.filename) : 'surat.pdf', 'surat.pdf');
    if (path.extname(filename).toLowerCase() !== '.pdf') filename = `${path.parse(filename).name}.pdf`;
    const [year] = meta.date.split('-');
    const dateLabel = meta.date;
    const relativePath = path.posix.join('surat', safeSegment(meta.sender, 'pengirim-tidak-dikenal'), year, `${dateLabel}_${filename}`);
    const remote = await nextcloud.upload(pdf, relativePath, 'application/pdf', '');
    if (!remote.uploaded) {
      await message.reply('Surat belum disimpan karena upload Nextcloud tidak aktif atau gagal. Metadata belum dicatat di database.');
      return true;
    }

    const nextcloudPath = `/${remote.remotePath}`;
    uploadedPath = nextcloudPath;
    try {
      shareUrl = await nextcloud.createPublicShare(relativePath, '');
    } catch (error) {
      console.warn('Link share surat tidak dapat dibuat:', error.message);
    }
    await database.save({ ...meta, nextcloudPath, filename });
    const shareInfo = shareUrl ? `Link share: ${shareUrl}` : 'Link share belum dapat dibuat. Pastikan fitur public share Nextcloud aktif.';
    await message.reply(`Surat berhasil diproses.\nPengirim: ${meta.sender}\nPerihal: ${meta.subject}\nTanggal: ${meta.date}\n${shareInfo}`);
  } catch (error) {
    console.error('Gagal memproses !surat:', error);
    if (uploadedPath) {
      const shareInfo = shareUrl ? ` Link share: ${shareUrl}` : '';
      await message.reply(`PDF sudah terunggah ke Nextcloud, tetapi pencatatan database gagal. Metadata belum tercatat.${shareInfo}`);
      return true;
    }
    await message.reply('Surat belum berhasil diproses. Periksa koneksi Nextcloud, database, dan format PDF, lalu coba lagi.');
  }
  return true;
}
