// A month's receipt photos, zipped, alongside the monthly report.
//
// Photos age out after ninety days. This goes out on the first of the month
// covering the month just ended, so finance has the images sixty days before
// anything is removed - rather than a zip arriving at the ninety-day mark,
// when nobody is thinking about it and missing it means losing them.
//
// Stored next to the CSV and collected the same way, through a signed URL
// that checks the caller is an admin or holds the Financials job. Not emailed:
// a month of photos would exceed what an email will carry.
const admin = require('firebase-admin');
const archiver = require('archiver');
const { PassThrough } = require('stream');

// Phone-sized photos (14 Dec 2026): a period's originals came to 50 MB, too
// heavy to download on a phone. Each photo is shrunk to 1600px on its long
// side as a JPEG - still easy to read - which brings a period to a few MB.
// Anything sharp cannot read (a PDF, an odd format) goes in as it was.
let sharp = null;
try { sharp = require('sharp'); } catch { sharp = null; }
async function shrink(bytes, name) {
  if (!sharp || !/\.(jpe?g|png|webp|heic|heif)$/i.test(name)) return { bytes, name };
  try {
    const out = await sharp(bytes).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
    if (out.length >= bytes.length) return { bytes, name };
    return { bytes: out, name: name.replace(/\.[^.]+$/, '.jpg') };
  } catch {
    return { bytes, name };
  }
}

const ZONE = 'America/Chicago';

// 2026-09-14_Michele_142.77_Marriott-Birmingham.jpg
//
// Date first so they sort chronologically in any file browser, then who
// submitted it, the amount, and where - readable without opening anything.
// Which receipts get a photo in the zip - and so a photo number in the sheet.
const hasPhoto = (r) => Boolean(r.storagePath && !r.imageDeletedAt && !r.voided);

function nameFor(r, number) {
  const safe = (v) =>
    String(v ?? '')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 40);

  const ext = (r.storagePath ?? '').split('.').pop()?.toLowerCase() || 'jpg';
  const amount = ((r.amountCents ?? 0) / 100).toFixed(2);

  // The index keeps two receipts from the same person, day and place from
  // colliding inside the zip.
  // The photo number first, matching the "Photo" column in the spreadsheet.
  return [
    String(number).padStart(3, '0'),
    r.dateSpent ?? 'undated',
    safe(r.submittedByName),
    amount,
    safe(r.where),
  ].join('_') + '.' + ext;
}

/**
 * Builds the zip and returns its storage path, or null when the month had no
 * photos worth archiving.
 */
async function buildReceiptArchive(receipts, monthKey, photoNo = null) {
  const bucket = admin.storage().bucket();

  const withPhotos = receipts.filter(hasPhoto);
  if (withPhotos.length === 0) return null;

  const path = `expenseReports/${monthKey}-receipts.zip`;
  const file = bucket.file(path);

  const passthrough = new PassThrough();
  const upload = file.createWriteStream({ contentType: 'application/zip' });
  // Listened for before anything is written: a small archive can finish
  // uploading before finalize() returns, and a listener attached after that
  // waits forever.
  const uploaded = new Promise((resolve, reject) => {
    upload.on('finish', resolve);
    upload.on('error', reject);
  });
  passthrough.pipe(upload);

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.pipe(passthrough);

  let added = 0;

  for (let i = 0; i < withPhotos.length; i++) {
    const r = withPhotos[i];
    try {
      const [original] = await bucket.file(r.storagePath).download();
      const { bytes, name } = await shrink(original, nameFor(r, photoNo?.get(r.id) ?? i + 1));
      archive.append(bytes, { name });
      added++;
    } catch (err) {
      // One unreadable photo should not cost the whole archive.
      console.error('Receipt photo skipped: ' + r.storagePath + ' - ' + err.message);
    }
  }

  if (added === 0) {
    archive.abort();
    return null;
  }

  await archive.finalize();
  await uploaded;

  console.log('Archived ' + added + ' receipt photo(s) for ' + monthKey + '.');
  return path;
}

module.exports = { buildReceiptArchive, hasPhoto };
