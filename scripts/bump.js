const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'src', 'manifest.json');
const PACKAGE_PATH = path.join(ROOT, 'package.json');
const PACKAGE_LOCK_PATH = path.join(ROOT, 'package-lock.json');
const POPUP_HTML_PATH = path.join(ROOT, 'src', 'popup', 'popup.html');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function computeNextVersion(current, arg) {
  if (!arg) {
    throw new Error('Usage: node scripts/bump.js <patch|minor|major|X.Y.Z>');
  }

  if (SEMVER_RE.test(arg)) {
    return arg;
  }

  const match = current.match(SEMVER_RE);
  if (!match) {
    throw new Error(`Current version "${current}" is not valid X.Y.Z semver.`);
  }

  let [major, minor, patch] = match.slice(1).map(Number);
  switch (arg.toLowerCase()) {
    case 'patch':
      patch += 1;
      break;
    case 'minor':
      minor += 1;
      patch = 0;
      break;
    case 'major':
      major += 1;
      minor = 0;
      patch = 0;
      break;
    default:
      throw new Error(`Invalid bump target "${arg}". Use patch, minor, major, or X.Y.Z.`);
  }

  return `${major}.${minor}.${patch}`;
}

function updateJsonVersion(filePath, nextVersion, updateLockRoot = false) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const hasTrailingNewline = raw.endsWith('\n');
  const data = JSON.parse(raw);

  data.version = nextVersion;
  if (updateLockRoot && data.packages && data.packages['']) {
    data.packages[''].version = nextVersion;
  }

  let output = JSON.stringify(data, null, 2);
  if (eol === '\r\n') {
    output = output.replace(/\n/g, '\r\n');
  }
  if (hasTrailingNewline) {
    output += eol;
  }
  fs.writeFileSync(filePath, output, 'utf8');
}

function updatePopupHtml(filePath, nextVersion) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const badgeRe = /(<span class="version-badge">v)[^<]+(<\/span>)/;
  if (!badgeRe.test(raw)) {
    throw new Error(`Could not find .version-badge in ${filePath}`);
  }
  const updated = raw.replace(badgeRe, `$1${nextVersion}$2`);
  fs.writeFileSync(filePath, updated, 'utf8');
}

function main() {
  const arg = process.argv[2];
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const currentVersion = manifest.version;
  const nextVersion = computeNextVersion(currentVersion, arg);

  if (nextVersion === currentVersion) {
    console.log(`[BUMP] Version is already v${currentVersion}. Nothing to update.`);
    return;
  }

  updateJsonVersion(MANIFEST_PATH, nextVersion);
  updateJsonVersion(PACKAGE_PATH, nextVersion);
  if (fs.existsSync(PACKAGE_LOCK_PATH)) {
    updateJsonVersion(PACKAGE_LOCK_PATH, nextVersion, true);
  }
  updatePopupHtml(POPUP_HTML_PATH, nextVersion);

  console.log(`[BUMP] Updated version: v${currentVersion} -> v${nextVersion}`);
  console.log('[BUMP] Files updated:');
  console.log('  - src/manifest.json');
  console.log('  - package.json');
  if (fs.existsSync(PACKAGE_LOCK_PATH)) {
    console.log('  - package-lock.json');
  }
  console.log('  - src/popup/popup.html');
}

try {
  main();
} catch (err) {
  console.error(`[BUMP] Error: ${err.message}`);
  process.exit(1);
}
